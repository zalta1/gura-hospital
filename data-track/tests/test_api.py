import io
from datetime import timedelta

from app import lab_state
from app.db import SessionLocal
from app.models import LabOrder, TestCatalog, utcnow

from .conftest import H


def test_alias_resolution(client):
    for q, code in [("FBC", "CBC"), ("full blood count", "CBC"), ("kipimo cha damu", "CBC"),
                    ("complet blod count", "CBC"), ("HbA1c", "HBA1C"), ("kidney function test", "UE")]:
        r = client.get("/labs/tests/resolve", params={"q": q}, headers=H).json()
        assert r["code"] == code, (q, r)
    assert client.get("/labs/tests/resolve", params={"q": "zzzqqq"}, headers=H).json()["code"] is None


def test_same_name_is_ambiguous_until_dob(client):
    r = client.get("/patients/search", params={"name": "John Kamau"}, headers=H).json()
    assert r["confidence"] == "ambiguous" and len(r["matches"]) == 2
    r = client.get("/patients/search", params={"name": "John Kamau", "dob": "1994-07-29"}, headers=H).json()
    assert r["confidence"] == "exact" and r["matches"][0]["patient"]["phone"] == "+254700000002"
    r = client.get("/patients/search", params={"name": "Jon Kamua", "dob": "1968-03-14"}, headers=H).json()
    assert r["matches"] and r["matches"][0]["patient"]["dob"] == "1968-03-14"


def test_lab_state_machine_and_audit(client):
    o = client.post("/labs/orders", json={"mrn": "GH-T00003", "test": "FBC"}, headers=H).json()
    assert o["status"] == "ordered" and o["test_code"] == "CBC" and not o["stuck"]
    no = o["order_no"]
    assert client.post(f"/labs/orders/{no}/status", json={"status": "ready"}, headers=H).status_code == 409
    for s in ["sample_taken", "in_lab", "processing", "ready"]:
        o = client.post(f"/labs/orders/{no}/status", json={"status": s}, headers=H).json()
    assert o["status"] == "ready" and "ready" in o["patient_message"].lower()
    assert [t["state"] for t in o["timeline"]][:5] == ["done"] * 4 + ["current"]
    assert client.post(f"/labs/orders/{no}/status", json={"status": "cancelled"}, headers=H).status_code == 409
    hist = client.get(f"/labs/orders/{no}/history", headers=H).json()
    assert [h["to"] for h in hist] == ["ordered", "sample_taken", "in_lab", "processing", "ready"]
    trail = client.get("/audit", params={"entity_id": o["order_id"]}, headers=H).json()
    assert len(trail) == 5 and all(a["actor"] == "test:pytest" for a in trail)


def test_stuck_detection_and_dashboard(client):
    o = client.post("/labs/orders", json={"mrn": "GH-T00003", "test": "lipid"}, headers=H).json()
    with SessionLocal() as db:
        row = db.get(LabOrder, o["order_id"])
        row.status_updated_at = utcnow() - timedelta(hours=5)
        db.commit()
    got = client.get(f"/labs/orders/{o['order_no']}", headers=H).json()
    assert got["stuck"] and "no update" in got["stuck_reason"]
    stuck = client.get("/dashboard/stuck-labs", headers=H).json()
    assert any(s["order_no"] == o["order_no"] for s in stuck)
    assert client.get("/dashboard/summary", headers=H).json()["labs"]["stuck"] >= 1
    lk = client.get("/labs/lookup", params={"mrn": "GH-T00003"}, headers=H).json()
    assert any(x["stuck"] for x in lk["orders"])


def test_urgent_limits_are_tighter():
    t = TestCatalog(code="X", name="x", category="c", desk="d", expected_minutes=120)
    a = LabOrder(status="in_lab", priority="routine", test=t)
    b = LabOrder(status="in_lab", priority="urgent", test=t)
    assert lab_state.stage_limit_minutes(b) < lab_state.stage_limit_minutes(a)


def test_camp_csv_funnel_and_followups(client):
    camp = client.post("/camps", json={"name": "Test camp", "camp_type": "diabetes", "held_on": "2026-11-20"},
                       headers=H).json()
    csv_body = ("name,phone,dob,reason,risk,language\n"
                "Mary Njeri,0722 111 222,1975-05-12,RBS 15 mmol/L,high,en\n"
                ",0700,,,,\n"
                "Juma Ali,0711222333,,BP 170/110,medium,sw\n")
    r = client.post(f"/camps/{camp['id']}/referrals/csv",
                    files={"file": ("c.csv", io.BytesIO(csv_body.encode()))}, headers=H).json()
    assert r["created"] == 2 and len(r["skipped"]) == 1
    refs = client.get("/referrals", params={"camp_id": camp["id"]}, headers=H).json()
    assert {x["phone"] for x in refs} == {"+254722111222", "+254711222333"}
    ids = {x["id"] for x in refs}
    due = client.get("/followups/due", params={"include_future_hours": 500}, headers=H).json()
    assert len([t for t in due if t["referral_id"] in ids]) == 4 + 3
    rid = next(x["id"] for x in refs if x["reason"].startswith("RBS"))
    u = client.patch(f"/referrals/{rid}", json={"status": "booked"}, headers=H).json()
    assert u["status"] == "booked" and u["booked_at"]
    due = client.get("/followups/due", params={"include_future_hours": 500}, headers=H).json()
    assert not [t for t in due if t["referral_id"] == rid]
    assert client.patch(f"/referrals/{rid}", json={"status": "referred"}, headers=H).status_code == 409
    f = client.get(f"/camps/{camp['id']}/funnel", headers=H).json()
    assert f["total_referred"] == 2 and f["by_status"]["booked"] == 1


def test_booking_flow(client):
    r = client.post("/bookings", headers=H, json={
        "channel": "whatsapp", "raw_text": "naomba miadi", "language": "sw", "patient_name": "Hassan Ali"}).json()
    assert r["booking"]["status"] == "needs_info" and "phone" in r["missing_fields"]
    assert "tafadhali tuma" in r["reply_hint"].lower()
    r = client.post("/bookings", headers=H, json={
        "channel": "whatsapp", "raw_text": "book me", "patient_name": "Amina Wanjiru", "dob": "1980-01-05",
        "reason": "review", "clinic": "General Outpatient"}).json()
    assert r["booking"]["patient_id"] and r["booking"]["status"] == "pending" and r["suggested_slots"]
    slot = r["suggested_slots"][0]["id"]
    ok = client.post(f"/bookings/{r['booking']['id']}/confirm", json={"slot_id": slot}, headers=H)
    assert ok.status_code == 200 and ok.json()["status"] == "confirmed"
    r2 = client.post("/bookings", headers=H, json={
        "channel": "sms", "raw_text": "x", "patient_name": "Amina Wanjiru", "dob": "1980-01-05",
        "reason": "r", "clinic": "General Outpatient"}).json()
    clash = client.post(f"/bookings/{r2['booking']['id']}/confirm", json={"slot_id": slot}, headers=H)
    assert clash.status_code == 409
    q = client.get("/engagement", params={"kind": "booking_confirmation", "status": "queued"}, headers=H).json()
    assert q


def test_post_visit_and_feedback(client):
    p = client.get("/patients/search", params={"mrn": "GH-T00003"}, headers=H).json()["matches"][0]["patient"]
    fb = client.post("/feedback", headers=H, json={"patient_id": p["id"], "feeling": "worse", "rating": 2}).json()
    assert fb["direction"] == "inbound"
    due = client.get("/followups/due", headers=H).json()
    assert any(t["task_type"] == "clinical_callback" and t["patient_id"] == p["id"] for t in due)
    s = client.get(f"/patients/{p['id']}/summary", headers=H).json()
    assert s["patient"]["mrn"] == "GH-T00003"


def test_pages(client):
    assert client.get("/admin").status_code == 200 and client.get("/track").status_code == 200
