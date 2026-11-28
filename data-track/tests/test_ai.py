"""AI-layer tests. The data API runs in-process; Claude is replaced by a scripted fake where the live path matters."""
from datetime import date
from types import SimpleNamespace

import pytest

from ai_layer import agent as agent_mod
from ai_layer import rag, rules, workflows as wf_mod
from ai_layer.agent import ChatAgent
from ai_layer.data_client import DataClient
from ai_layer.llm import LLMRefusal
from ai_layer.tools import Session, ToolBox
from ai_layer.workflows import Workflows

from .conftest import H


@pytest.fixture()
def data(client):
    dc = DataClient()
    client.headers.update({"X-Actor": "ai:test", "X-Role": "service_account"})
    dc._c = client  # route through the in-process data API
    return dc


# ------------------------------------------------------------------ safety rules
@pytest.mark.parametrize("text,cat", [
    ("my father has chest pain and sweating", "chest_pain"),
    ("she cannot breathe please help", "breathing"),
    ("mtoto amezimia na hapumui vizuri", "unconscious"),
    ("nina maumivu ya kifua makali", "chest_pain"),
    ("nataka kufa", "self_harm"),
    ("he is having a seizure", "seizure"),
])
def test_emergency_detected(text, cat):
    assert cat in rules.detect_emergency(text)


@pytest.mark.parametrize("text", ["Can I book an appointment tomorrow morning?", "where is my CBC result",
                                  "nataka kuona daktari wa sukari", "my chest x-ray result please"])
def test_no_false_emergency(text):
    assert rules.detect_emergency(text) == []


# ------------------------------------------------------------------ rule extraction (offline mode)
def test_rule_extraction_english_and_swahili():
    today = date(2026, 11, 28)  # a Saturday
    a = rules.rule_extract_booking("Hi, I'd like to see a diabetes doctor tomorrow morning. I'm Mary Njeri, 0722 123 456, "
                                   "born 12/05/1975. Sugar has been high.", today)
    assert a["patient_name"] == "Mary Njeri" and a["phone"] == "0722123456" and a["dob"] == "1975-05-12"
    assert a["clinic"] == "Diabetes Clinic" and a["preferred_date"] == "2026-11-29" and a["preferred_time"] == "morning"
    assert a["language"] == "en"
    b = rules.rule_extract_booking("Habari, naomba miadi na daktari wa moyo Ijumaa. Naitwa Hassan Ali, 0711 998 877.", today)
    assert b["language"] == "sw" and b["clinic"] == "Cardiology Clinic" and b["preferred_date"] == "2026-12-04"
    assert b["patient_name"] == "Hassan Ali" and b["phone"] == "0711998877"
    c = rules.rule_extract_booking("Book me for antenatal on Monday 3pm. Linet Chebet 0733445566", today)
    assert c["clinic"] == "Antenatal Clinic" and c["preferred_time"] == "15:00" and c["patient_name"] == "Linet Chebet"


def test_checkin_rules():
    assert rules.rule_classify_checkin("3")["feeling"] == "worse"
    assert rules.rule_classify_checkin("Nimepata nafuu, asante")["feeling"] == "better"
    assert rules.rule_classify_checkin("Bado najihisi vilevile")["feeling"] == "same"
    r = rules.rule_classify_checkin("I feel better but the fever came back")
    assert r["feeling"] == "worse" and r["needs_callback"]  # worse beats better: safer


# ------------------------------------------------------------------ RAG
def test_bm25_finds_relevant_chunk():
    docs = [{"id": "1", "kind": "hospital_kb", "text": "Visiting hours are 2pm to 4pm daily.", "metadata": {}},
            {"id": "2", "kind": "test_glossary", "text": "Lipid profile measures cholesterol and fats.", "metadata": {}},
            {"id": "3", "kind": "hospital_kb", "text": "Parking is free for outpatients.", "metadata": {}}]
    idx = rag.BM25Index(docs)
    assert idx.search("what are the visiting hours")[0]["id"] == "1"
    assert idx.search("cholesterol test")[0]["id"] == "2"
    assert idx.search("zzzz") == []


# ------------------------------------------------------------------ identity guardrails (the important part)
def test_find_patient_requires_dob_and_exact_match(data):
    tb = ToolBox(data, Session(id="s1"))
    assert tb.run("find_patient", {"name": "Amina Wanjiru"})[0]["status"] == "need_dob"
    assert tb.run("find_patient", {"dob": "1980-01-05"})[0]["status"] == "need_more_info"
    assert tb.run("find_patient", {"name": "Amina Wanjiru", "dob": "1999-09-09"})[0]["status"] == "not_found"
    assert tb.s.verified_patient_id is None
    out, err = tb.run("find_patient", {"name": "Amina Wanjiru", "dob": "1980-01-05"})
    assert out["status"] == "verified" and not err and tb.s.verified_patient_id
    assert "phone" not in out and "dob" not in out  # minimum necessary


def test_patient_tools_blocked_until_verified(data):
    tb = ToolBox(data, Session(id="s2"))
    for name, args in (("get_lab_status", {}), ("record_checkin", {"feeling": "better"})):
        out, err = tb.run(name, args)
        assert err and "not verified" in out["error"]


def test_same_name_resolved_only_with_matching_dob(data):
    tb = ToolBox(data, Session(id="s3"))
    out, _ = tb.run("find_patient", {"name": "John Kamau", "dob": "1968-03-14"})
    assert out["status"] == "verified"
    tb2 = ToolBox(data, Session(id="s4"))
    out, _ = tb2.run("find_patient", {"name": "John Kamau", "dob": "1970-01-01"})
    assert out["status"] == "not_found" and not tb2.s.verified_patient_id


# ------------------------------------------------------------------ agent (rule-based mode, real data API)
@pytest.fixture()
def offline(monkeypatch):
    monkeypatch.setattr(agent_mod, "live_mode", lambda: False)
    monkeypatch.setattr(wf_mod, "live_mode", lambda: False)


def test_lab_status_conversation(client, data, offline):
    client.post("/labs/orders", json={"mrn": "GH-T00003", "test": "FBC"}, headers=H)
    ag = ChatAgent(data=data)
    r1 = ag.respond("wa-1", "Hi, where is my blood count result?", "whatsapp")
    assert "date of birth" in r1["reply"].lower() and not r1["verified"]
    r2 = ag.respond("wa-1", "Amina Wanjiru, born 5 January 1980", "whatsapp")
    assert r2["verified"] and "Complete Blood Count" in r2["reply"]
    sw = ChatAgent(data=data).respond("wa-2", "Habari, matokeo yangu ya kipimo yako wapi? Naitwa Amina Wanjiru, nilizaliwa 05/01/1980", "sms")
    assert sw["verified"] and sw["language"] == "sw"


def test_emergency_short_circuits_and_flags(client, data, offline):
    ag = ChatAgent(data=data)
    r = ag.respond("wa-3", "Please help my mother has chest pain and cannot breathe", "whatsapp")
    assert r["mode"] == "safety" and r["flagged"] and "Emergency" in r["reply"]
    due = client.get("/followups/due", headers=H).json()
    assert any(t["task_type"] == "emergency_flag" for t in due)
    sw = ag.respond("wa-4", "Mtoto amezimia, tafadhali msaada", "sms")
    assert sw["mode"] == "safety" and "dharura" in sw["reply"].lower()


def test_booking_intake_swahili_offline(client, data, offline):
    out = Workflows(data=data).booking_intake("Habari, naomba miadi na daktari wa moyo kesho asubuhi. Naitwa Hassan Ali, 0711 998 877.",
                                              "sms")
    assert out["mode"] == "rules" and out["booking"]["language"] == "sw" and out["booking"]["status"] in ("pending", "needs_info")
    assert out["booking"]["phone"] == "+254711998877" and out["booking"]["clinic"] == "Cardiology Clinic"
    assert out["reply"]  # a reply in the patient's language is always produced
    em = Workflows(data=data).booking_intake("I want to book, my husband has severe chest pain", "whatsapp")
    assert em["emergency"] and em["booking"] is None


def test_checkin_worse_creates_callback(client, data, offline):
    pid = client.get("/patients/search", params={"mrn": "GH-T00001"}, headers=H).json()["matches"][0]["patient"]["id"]
    out = Workflows(data=data).checkin_reply(pid, "3", channel="sms")
    assert out["classification"]["feeling"] == "worse" and "nurse" in out["reply"].lower()
    due = client.get("/followups/due", headers=H).json()
    assert any(t["task_type"] == "clinical_callback" and t["patient_id"] == pid for t in due)


def test_patient_brief_warns_about_namesakes(client, data, offline):
    pid = client.get("/patients/search", params={"mrn": "GH-T00001"}, headers=H).json()["matches"][0]["patient"]["id"]
    b = Workflows(data=data).patient_brief(pid)
    assert b["namesakes"] >= 1 and "WARNING" in b["brief"] and "verify" in b["brief"]


# ------------------------------------------------------------------ live path with a scripted fake Claude
class FakeLLM:
    def __init__(self, script):
        self.script, self.calls = list(script), []

    def create(self, **kw):
        self.calls.append({**kw, "messages": list(kw.get("messages", []))})  # snapshot: the agent mutates its list
        nxt = self.script.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt

    def json_call(self, *a, **k):
        nxt = self.script.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return nxt


def _tool(id_, tool_name, **inp):
    return SimpleNamespace(type="tool_use", id=id_, name=tool_name, input=inp)


def _resp(*blocks, stop="tool_use"):
    return SimpleNamespace(content=list(blocks), stop_reason=stop)


def test_live_tool_loop(client, data, monkeypatch):
    monkeypatch.setattr(agent_mod, "live_mode", lambda: True)
    client.post("/labs/orders", json={"mrn": "GH-T00003", "test": "lipid"}, headers=H)
    llm = FakeLLM([
        _resp(_tool("t1", "find_patient", name="Amina Wanjiru", dob="1980-01-05")),
        _resp(_tool("t2", "get_lab_status"), _tool("t3", "explain_test", name="FBC")),
        _resp(SimpleNamespace(type="text", text="Hi Amina, your lipid profile is in progress."), stop="end_turn"),
    ])
    ag = ChatAgent(data=data, llm=llm)
    out = ag.respond("live-1", "where is my result? Amina Wanjiru 5 Jan 1980", "whatsapp")
    assert out["mode"] == "live" and out["verified"] and "lipid" in out["reply"].lower()
    # all tool results of one assistant turn go back in ONE user message
    second_results = llm.calls[2]["messages"][-1]["content"]
    assert [r["tool_use_id"] for r in second_results] == ["t2", "t3"]
    assert "tool_choice" not in llm.calls[0]  # forced tool choice is a 400 on Opus 5.5


def test_live_refusal_and_errors_degrade_to_rules(client, data, monkeypatch):
    monkeypatch.setattr(agent_mod, "live_mode", lambda: True)
    for boom in (LLMRefusal("cyber"), RuntimeError("network down")):
        ag = ChatAgent(data=data, llm=FakeLLM([boom]))
        out = ag.respond(f"live-{type(boom).__name__}", "hello, where is my lab result?", "web")
        assert out["mode"] == "rules" and out["reply"]


def test_live_emergency_never_reaches_model(client, data, monkeypatch):
    monkeypatch.setattr(agent_mod, "live_mode", lambda: True)
    llm = FakeLLM([])  # any model call would pop from an empty script and raise
    out = ChatAgent(data=data, llm=llm).respond("live-em", "he is unconscious and not breathing", "sms")
    assert out["mode"] == "safety" and llm.calls == []


def test_live_extraction_used_and_safety_overrides(client, data, monkeypatch):
    monkeypatch.setattr(wf_mod, "live_mode", lambda: True)
    extraction = {"patient_name": "Joyce Wambui", "phone": "0733111222", "dob": "1990-02-03", "reason": "Child with fever",
                  "clinic": "General Outpatient", "preferred_date": None, "preferred_time": "morning", "urgency": "routine",
                  "red_flag": False, "language": "en", "confidence": 0.9}
    out = Workflows(data=data, llm=FakeLLM([extraction])).booking_intake("kindly book me", "whatsapp")
    assert out["mode"] == "live" and out["booking"]["patient_name"] == "Joyce Wambui"
    flagged = dict(extraction, red_flag=True)  # model-detected red flag also short-circuits
    out = Workflows(data=data, llm=FakeLLM([flagged])).booking_intake("something worrying", "whatsapp")
    assert out["emergency"] and out["booking"] is None


# ------------------------------------------------------------------ safety must never lie about alerting staff
class DownData:
    """Data API that is unreachable / rejecting everything."""

    def __getattr__(self, name):
        def boom(*a, **k):
            raise ConnectionError("data API down")
        return boom


def test_emergency_reply_does_not_claim_alert_when_flag_fails(monkeypatch):
    monkeypatch.setattr(agent_mod, "live_mode", lambda: False)
    out = ChatAgent(data=DownData()).respond("down-1", "she cannot breathe and has chest pain", "whatsapp")
    assert out["mode"] == "safety" and "Emergency" in out["reply"]  # advice still goes out
    assert "alerted" not in out["reply"] and out["flagged"] is False and out["flag_failed"] is True


def test_booking_emergency_does_not_claim_alert_when_flag_fails(monkeypatch):
    monkeypatch.setattr(wf_mod, "live_mode", lambda: False)
    out = Workflows(data=DownData()).booking_intake("book me, my husband has severe chest pain", "sms")
    assert out["emergency"] and "alerted" not in out["reply"] and out["flag_failed"]


def test_emergency_reply_claims_alert_only_on_success(client, data, offline):
    out = ChatAgent(data=data).respond("ok-1", "he is having a seizure", "sms")
    assert out["flagged"] and "alerted our staff" in out["reply"]


def test_symptoms_with_still_are_worse_not_same():
    for txt in ("Bado najisikia homa na maumivu", "I still have a fever", "still in pain", "not getting better"):
        r = rules.rule_classify_checkin(txt)
        assert r["feeling"] == "worse" and r["needs_callback"], txt
    assert rules.rule_classify_checkin("Bado najihisi vilevile")["feeling"] == "same"
