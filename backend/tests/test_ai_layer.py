"""Ported AI layer (xtensionlabs, data-track/tests/test_ai.py) adapted to the main backend.

Offline only: no key, GURA_AI_MODE=mock, and httpx.post is booby-trapped so any network call fails the test.
The live path is exercised with an injected fake transport, never the real API.
"""
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

from app.ai_layer import catalog, config, rag, rules, workflows
from app.ai_layer.llm import LLM, LLMError, LLMRefusal
from app.core.rate_limit import limiter
from app.db.base import Base
from app.db.session import engine
from app.main import create_app
from app.seed_p1 import seed_p1
from app.services import ai


def _no_network(*a, **k):
    raise AssertionError("network call attempted in an offline test")


@pytest.fixture(autouse=True)
def _offline(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_MODEL", raising=False)
    monkeypatch.setenv("GURA_AI_MODE", "mock")
    monkeypatch.setattr(httpx, "post", _no_network)


@pytest.fixture(scope="module")
def client() -> TestClient:
    Base.metadata.create_all(bind=engine)
    seed_p1()
    limiter._hits.clear()
    return TestClient(create_app())


@pytest.fixture(scope="module")
def staff_headers(client) -> dict:
    r = client.post("/auth/demo-login", json={"persona": "staff"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


# ------------------------------------------------------------------ safety rules (EN + SW)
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


def test_language_detection():
    assert rules.detect_language("Habari, naomba miadi na daktari kesho asubuhi") == "sw"
    assert rules.detect_language("Hello, I would like to book an appointment") == "en"
    assert workflows.triage("Mtoto amezimia, tafadhali msaada")["language"] == "sw"


# ------------------------------------------------------------------ rule extraction / classification
def test_rule_extraction_english_and_swahili():
    today = date(2026, 11, 28)  # a Saturday
    a = rules.rule_extract_booking("Hi, I'd like to see a diabetes doctor tomorrow morning. I'm Mary Njeri, 0722 123 456, "
                                   "born 12/05/1975. Sugar has been high.", today)
    assert a["patient_name"] == "Mary Njeri" and a["phone"] == "0722123456" and a["dob"] == "1975-05-12"
    assert a["clinic"] == "Diabetes Clinic" and a["preferred_date"] == "2026-11-29" and a["preferred_time"] == "morning"
    b = rules.rule_extract_booking("Habari, naomba miadi na daktari wa moyo Ijumaa. Naitwa Hassan Ali, 0711 998 877.", today)
    assert b["language"] == "sw" and b["clinic"] == "Cardiology Clinic" and b["preferred_date"] == "2026-12-04"
    assert b["patient_name"] == "Hassan Ali"


def test_checkin_classification():
    assert workflows.classify_checkin("3")["label"] == "worse"
    assert workflows.classify_checkin("Nimepata nafuu, asante")["label"] == "better"
    assert workflows.classify_checkin("Bado najihisi vilevile")["label"] == "same"
    r = workflows.classify_checkin("I feel better but the fever came back")
    assert r["label"] == "worse" and r["needs_callback"] and r["mode"] == "rules"
    em = workflows.classify_checkin("I feel better but now I can't breathe")
    assert em["emergency"] and em["label"] == "worse" and "Emergency" in em["reply"]


# ------------------------------------------------------------------ live path via fake transport; model never suppresses safety
def _fake_transport(payload_text: str, calls: list, stop: str = "end_turn"):
    def t(body):
        calls.append(body)
        return {"content": [{"type": "text", "text": payload_text}], "stop_reason": stop}
    return t


def test_model_cannot_suppress_emergency():
    calls: list = []
    ok = ('{"patient_name":null,"phone":null,"dob":null,"reason":"checkup","clinic":null,"preferred_date":null,'
          '"preferred_time":null,"urgency":"routine","red_flag":false,"language":"en","confidence":0.9}')
    out = workflows.booking_intake("book me, my husband has severe chest pain", llm=LLM(_fake_transport(ok, calls)))
    assert out["mode"] == "live" and out["emergency"] and "chest_pain" in out["categories"]
    assert calls[0]["model"] == config.model_for("extract")
    c = workflows.classify_checkin("she cannot breathe", llm=LLM(_fake_transport(
        '{"feeling":"better","rating":null,"returned_to_hospital":null,"needs_callback":false,'
        '"sentiment":"positive","red_flag":false,"language":"en"}', calls)))
    assert c["emergency"] and c["label"] == "worse" and c["needs_callback"]


def test_model_red_flag_also_counts_and_refusal_falls_back():
    flagged = ('{"patient_name":null,"phone":null,"dob":null,"reason":null,"clinic":null,"preferred_date":null,'
               '"preferred_time":null,"urgency":"urgent","red_flag":true,"language":"en","confidence":0.5}')
    assert workflows.booking_intake("something worrying", llm=LLM(_fake_transport(flagged, [])))["emergency"]
    refused = LLM(_fake_transport("", [], stop="refusal"))
    with pytest.raises(LLMRefusal):
        refused.json_call("s", "u", {"type": "object"})
    out = workflows.booking_intake("diabetes clinic tomorrow", llm=refused)
    assert out["mode"] == "rules" and out["extraction"]["clinic"] == "Diabetes Clinic"
    with pytest.raises(LLMError):
        LLM(_fake_transport("not json", [])).json_call("s", "u", {"type": "object"})


def test_mock_mode_never_calls_network(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-fake")  # even with a key, mock stays offline
    assert config.live_mode() is False
    assert workflows.booking_intake("eye doctor kesho")["mode"] == "rules"
    assert workflows.classify_checkin("2")["mode"] == "rules"
    with pytest.raises(LLMError):
        LLM().json_call("s", "u", {"type": "object"})
    monkeypatch.setenv("GURA_AI_MODE", "auto")
    assert config.live_mode() is True
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert config.live_mode() is False


def test_model_routing(monkeypatch):
    assert "haiku" in config.model_for("extract") and "sonnet" in config.model_for("brief")
    monkeypatch.setenv("AI_MODEL", "claude-opus-5-5")
    assert config.model_for("extract") == "claude-opus-5-5"


# ------------------------------------------------------------------ RAG + alias explainer
def test_bm25_finds_relevant_chunk():
    docs = [{"id": "1", "title": "", "text": "Visiting hours are 2pm to 4pm daily."},
            {"id": "2", "title": "", "text": "Lipid profile measures cholesterol and fats."},
            {"id": "3", "title": "", "text": "Parking is free for outpatients."}]
    idx = rag.BM25Index(docs)
    assert idx.search("what are the visiting hours")[0]["id"] == "1"
    assert idx.search("cholesterol test")[0]["id"] == "2"
    assert idx.search("zzzz") == []


def test_knowledge_base_index_is_sectioned_and_cached():
    docs = rag.load_docs()
    assert len(docs) > 10 and all(d["source"].endswith(".md") and d["text"] for d in docs)
    assert rag.get_index() is rag.get_index()
    secs = rag.split_sections("x.md", "# A\nintro\n## B\nbody b\n## C\nbody c")
    assert [s["title"] for s in secs] == ["A", "A > B", "A > C"]


@pytest.mark.parametrize("name,code", [("FBC", "CBC"), ("full blood count", "CBC"), ("kipimo cha damu", "CBC"),
                                       ("complet blod count", "CBC"), ("bs for mps", "MRDT"), ("HbA1c", "HBA1C"),
                                       ("cholesterol", "LIPID")])
def test_alias_explainer(name, code):
    out = workflows.explain_test(name)
    assert out["found"] and out["code"] == code
    low = out["explanation"].lower()
    assert not any(w in low for w in ("positive", "negative", "you have", "diagnos", "abnormal"))


def test_alias_unknown():
    out = workflows.explain_test("zzqq")
    assert not out["found"] and out["match"] == "none" and out["explanation"]
    assert catalog.resolve_test("")[2] == "none"


# ------------------------------------------------------------------ services.ai reconciliation (PR #2 paths)
def test_parse_booking_runs_emergency_first():
    d = ai.parse_booking("Nataka miadi, nina maumivu ya kifua")
    assert d.emergency and "chest_pain" in d.emergency["categories"] and d.emergency["language"] == "sw"
    assert d.needs_staff_review is True
    assert ai.parse_booking("eye doctor kesho asubuhi").emergency is None


def test_doctor_draft_switches_to_urgent_on_emergency_wording():
    text, source = ai.draft_doctor_reply("Amina Test", [{"sender": "patient", "body": "I have chest pain since morning"}])
    assert source == "fallback" and "come in" in text


# ------------------------------------------------------------------ /ai endpoints
def test_parse_booking_endpoint_additive(client, staff_headers):
    r = client.post("/ai/parse-booking", json={"text": "I'm Mary Njeri, diabetes clinic tomorrow morning 0722123456"},
                    headers=staff_headers)
    assert r.status_code == 200, r.text
    j = r.json()
    for k in ("department", "preferred_date", "preferred_time_window", "phone", "confidence", "source",
              "needs_staff_review"):
        assert k in j
    assert j["emergency"] is None and j["clinic"] == "Diabetes Clinic" and j["patient_name"] == "Mary Njeri"
    em = client.post("/ai/parse-booking", json={"text": "book me please, my baby is not breathing"}, headers=staff_headers)
    assert em.json()["emergency"]["categories"] and "Emergency" in em.json()["emergency"]["reply"]


def test_triage_endpoint(client, staff_headers):
    r = client.post("/ai/triage", json={"text": "Mtoto amezimia"}, headers=staff_headers).json()
    assert r["emergency"] and "unconscious" in r["categories"] and r["language"] == "sw" and "dharura" in r["reply"].lower()
    ok = client.post("/ai/triage", json={"text": "book me for Tuesday"}, headers=staff_headers).json()
    assert ok == {"emergency": False, "categories": [], "language": "en", "reply": None, "mode": "rules"}


def test_classify_and_explain_and_search_endpoints(client, staff_headers):
    c = client.post("/ai/classify-checkin", json={"text": "3"}, headers=staff_headers).json()
    assert c["label"] == "worse" and c["mode"] == "rules" and 0 < c["confidence"] <= 1
    e = client.post("/ai/explain-test", json={"name": "FBC"}, headers=staff_headers).json()
    assert e["code"] == "CBC" and e["match"] == "exact"
    s = client.get("/ai/knowledge/search", params={"q": "visiting hours", "k": 3}, headers=staff_headers).json()
    assert s["query"] == "visiting hours" and 0 < len(s["results"]) <= 3
    assert {"id", "source", "title", "text", "score"} <= set(s["results"][0])


def test_new_endpoints_require_auth_and_validate(client, staff_headers):
    assert client.post("/ai/triage", json={"text": "hi"}).status_code in (401, 403)
    assert client.get("/ai/knowledge/search", params={"q": "x"}).status_code in (401, 403)
    assert client.post("/ai/triage", json={"text": "   "}, headers=staff_headers).status_code == 422
