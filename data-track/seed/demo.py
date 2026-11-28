"""Step 3 - hand-crafted demo scenarios on top of the loaded Synthea cohort.

    python -I seed/demo.py            # idempotent: refuses to run twice
    python -I seed/demo.py --force    # wipes previous demo rows first

Always produces: stuck labs, same-name patients, alias/misspelt test names, a camp with
never-contacted referrals, post-visit check-ins (incl. a 'worse' reply), bilingual booking
requests, and a week of free clinic slots.
"""
from __future__ import annotations

import argparse
import random
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy import delete, select  # noqa: E402

from app import audit, followup_service, lab_state  # noqa: E402
from app.catalog import normalize, resolve_test, seed_catalog  # noqa: E402
from app.db import SessionLocal, engine  # noqa: E402
from app.models import (  # noqa: E402
    AuditLog, Base, BookingRequest, Camp, ClinicSlot, EngagementLog, FollowupTask, LabOrder,
    LabStatusHistory, Patient, ReferralEvent, Visit,
)
from app.patient_search import normalize_phone  # noqa: E402

UTC = timezone.utc
EAT = timezone(timedelta(hours=3))
rng = random.Random(2026)
DEMO_TAG = "demo"
CAMP_NAMES = ["Githurai Diabetes & BP Screening Camp", "Kitengela Hypertension Week"]


def mins_ago(now: datetime, m: int) -> datetime:
    return now - timedelta(minutes=m)


def wipe(db) -> None:
    camps = [c.id for c in db.scalars(select(Camp).where(Camp.name.in_(CAMP_NAMES)))]
    refs = [r.id for r in db.scalars(select(ReferralEvent).where(ReferralEvent.camp_id.in_(camps)))]
    db.execute(delete(FollowupTask).where(FollowupTask.referral_id.in_(refs)))
    db.execute(delete(ReferralEvent).where(ReferralEvent.id.in_(refs)))
    db.execute(delete(Camp).where(Camp.id.in_(camps)))
    demo_orders = [o.id for o in db.scalars(select(LabOrder).where(LabOrder.notes == DEMO_TAG))]
    db.execute(delete(LabStatusHistory).where(LabStatusHistory.order_id.in_(demo_orders)))
    db.execute(delete(LabOrder).where(LabOrder.id.in_(demo_orders)))
    db.execute(delete(BookingRequest))
    db.execute(delete(ClinicSlot))
    db.execute(delete(FollowupTask).where(FollowupTask.message_template.in_(["post_visit_checkin", "appointment_reminder", "clinical_callback", "emergency_flag", "staff_review"])))
    db.execute(delete(EngagementLog))
    db.execute(delete(Visit).where(Visit.synthea_encounter_id.is_(None)))
    db.commit()


def rename(p: Patient, first: str, last: str, sex: str) -> None:
    p.first_name, p.last_name, p.full_name_norm, p.sex = first, last, normalize(f"{first} {last}"), sex


def make_order(db, p: Patient, test: str, typed_as: str, *, stages: list[tuple[str, int]], priority="routine",
               now: datetime, ordered_by="Dr. Peter Mutua", flag: str | None = None) -> LabOrder:
    """stages = [(status, minutes_ago_it_was_reached), ...] in order, first must be 'ordered'."""
    t, conf, _ = resolve_test(db, test)
    assert t, test
    o = LabOrder(order_no=f"LAB-D{rng.randint(0, 999999):06d}", patient_id=p.id, test_code=t.code, ordered_name=typed_as,
                 ordered_by=ordered_by, priority=priority, notes=DEMO_TAG)
    o.test = t
    lab_state.create_order(db, o, actor=f"dr:{ordered_by}", actor_role="physician", at=mins_ago(now, stages[0][1]))
    for status, ago in stages[1:]:
        lab_state.advance(db, o, status, actor=rng.choice(["nurse.wambui", "lab.tech.otieno", "lab.tech.kaur"]),
                          actor_role="staff", at=mins_ago(now, ago), result_flag=flag if status == "ready" else None)
    return o


def lab_scenarios(db, now: datetime, pts: list[Patient]) -> dict[str, Patient]:
    named: dict[str, Patient] = {}
    amina, john_d, john_h, john_x, baraka, fatuma = pts[0], pts[1], pts[2], pts[3], pts[4], pts[5]
    rename(amina, "Amina", "Wanjiru", "female"); amina.preferred_language = "en"
    for jp, cond in ((john_d, ["Diabetes mellitus type 2"]), (john_h, ["Essential hypertension"]), (john_x, [])):
        rename(jp, "John", "Kamau", "male"); jp.conditions = cond
    rename(baraka, "Baraka", "Otieno", "male")
    rename(fatuma, "Fatuma", "Juma", "female"); fatuma.preferred_language = "sw"
    named.update(amina=amina, john_d=john_d, john_h=john_h, fatuma=fatuma, baraka=baraka)
    # make sure the three John Kamaus have clearly different DOBs
    john_d.dob, john_h.dob, john_x.dob = date(1968, 3, 14), date(1981, 11, 2), date(1994, 7, 29)

    # 1. "Where's my result?" - same service, three different names, one stuck for 5h
    make_order(db, amina, "FBC", "FBC", now=now, stages=[("ordered", 410), ("sample_taken", 385), ("in_lab", 300)])
    make_order(db, amina, "lipid panel", "Lipid Panel", now=now,
               stages=[("ordered", 95), ("sample_taken", 80), ("in_lab", 65), ("processing", 40)])
    make_order(db, amina, "HbA1c", "glycated hemoglobin", now=now,
               stages=[("ordered", 330), ("sample_taken", 310), ("in_lab", 290), ("processing", 250), ("ready", 180)],
               flag="abnormal")
    # 2. same-name patients, different records
    make_order(db, john_d, "full blood count", "Full Blood Count", now=now,
               stages=[("ordered", 70), ("sample_taken", 55), ("in_lab", 35), ("processing", 20)])
    make_order(db, john_h, "kidney function test", "Kidney function test", priority="urgent", now=now,
               stages=[("ordered", 220), ("sample_taken", 200)])  # stuck: sample never reached lab
    # 3. Kiswahili speaker, result ready
    make_order(db, fatuma, "kipimo cha malaria", "kipimo cha malaria", now=now,
               stages=[("ordered", 60), ("sample_taken", 50), ("in_lab", 40), ("processing", 30), ("ready", 12)],
               flag="normal")
    # 4. ready but uncollected for 2 days
    make_order(db, baraka, "LFT", "Liver function tests", now=now,
               stages=[("ordered", 3100), ("sample_taken", 3080), ("in_lab", 3050), ("processing", 3000), ("ready", 2900)],
               flag="normal")

    # 5. background traffic so the dashboard is lively: healthy in-flight + several more stuck
    others = pts[6:60]
    codes = ["CBC", "UE", "GLU", "LIPID", "UA", "MP", "CRP", "LFT", "TFT", "HBA1C"]
    plan = [("healthy", 28), ("stuck", 7)]
    i = 0
    for kind, n in plan:
        for _ in range(n):
            p = others[i % len(others)]; i += 1
            code = rng.choice(codes)
            t, *_ = resolve_test(db, code)
            tat = t.expected_minutes
            if kind == "healthy":
                last = rng.choice(["ordered", "sample_taken", "in_lab", "processing", "ready"])
                reached = {"ordered": 0, "sample_taken": 1, "in_lab": 2, "processing": 3, "ready": 4}[last]
                age = rng.randint(5, 25)
                ladder = [(s, age * (reached - k) + 1) for k, s in enumerate(lab_state.STATUSES[: reached + 1])]
                ladder[-1] = (last, rng.randint(1, 20))
                ladder = [(s, max(a, ladder[-1][1] + (reached - k))) for k, (s, a) in enumerate(ladder)]
            else:
                stage = rng.choice(["sample_taken", "in_lab", "processing"])
                limit = {"sample_taken": 45, "in_lab": 60, "processing": tat}[stage]
                stuck_for = int(limit * rng.uniform(1.6, 4))
                steps = ["ordered", "sample_taken", "in_lab", "processing"][: ["ordered", "sample_taken", "in_lab", "processing"].index(stage) + 1]
                ladder = [(s, stuck_for + 15 * (len(steps) - k)) for k, s in enumerate(steps)]
                ladder[-1] = (stage, stuck_for)
            make_order(db, p, code, code, now=now, stages=ladder, priority=rng.choice(["routine"] * 4 + ["urgent"]))
    return named


# ---------------------------------------------------------------- camps / referrals
WALKIN_FIRST = ["Wycliffe", "Lilian", "Peter", "Mary", "Hassan", "Joyce", "Samuel", "Naomi", "Kelvin", "Carol", "Stella", "Ibrahim"]
WALKIN_LAST = ["Mwangi", "Chebet", "Odhiambo", "Wambui", "Ali", "Nduta", "Kiprop", "Atieno", "Maina", "Njoki"]


def camp_scenarios(db, now: datetime, pts: list[Patient]) -> None:
    specs = [
        (CAMP_NAMES[0], "diabetes", "Githurai 45", 9, 60),
        (CAMP_NAMES[1], "hypertension", "Kitengela Social Hall", 3, 22),
    ]
    registered = pts[60:120]
    for cname, ctype, loc, days_ago, n in specs:
        camp = Camp(name=cname, camp_type=ctype, location=loc, held_on=(now - timedelta(days=days_ago)).date())
        db.add(camp); db.flush()
        referred_at = now - timedelta(days=days_ago, hours=-2)
        dist = (["referred"] * 30 + ["contacted"] * 20 + ["booked"] * 22 + ["attended"] * 17 + ["no_show"] * 7 + ["declined"] * 4)
        for k in range(n):
            status = dist[(k * 7) % len(dist)] if cname == CAMP_NAMES[0] else rng.choice(dist)
            if k < len(registered) and k % 2 == 0:
                p = registered[k]
                name, phone, dob, pid, lang = f"{p.first_name} {p.last_name}", p.phone, p.dob, p.id, p.preferred_language
            else:
                name = f"{rng.choice(WALKIN_FIRST)} {rng.choice(WALKIN_LAST)}"
                phone = normalize_phone(f"07{rng.choice('1234579')}{rng.randint(0, 9999999):07d}")
                dob, pid, lang = date(rng.randint(1950, 1990), rng.randint(1, 12), rng.randint(1, 28)), None, rng.choice(["en", "sw"])
            if ctype == "diabetes":
                reason, risk = (f"RBS {rng.uniform(11.5, 21):.1f} mmol/L", "high") if rng.random() < .35 else (f"RBS {rng.uniform(8.0, 11.4):.1f} mmol/L", "medium")
            else:
                s, d = rng.randint(145, 190), rng.randint(92, 118)
                reason, risk = f"BP {s}/{d}", "high" if s >= 170 or d >= 110 else "medium"
            r = ReferralEvent(camp_id=camp.id, patient_id=pid, name=name, phone=phone, dob=dob, language=lang,
                              reason=reason, risk=risk, referred_at=referred_at, last_updated_at=referred_at)
            db.add(r); db.flush()
            tasks = followup_service.plan_camp_followups(db, r, base=referred_at, actor="system:camp-import")
            # replay what already happened to this person
            if status in ("contacted", "booked", "attended", "no_show", "declined"):
                tasks[0].status, tasks[0].completed_at = "done", tasks[0].due_at + timedelta(hours=3)
                r.attempts, r.status = 1, "contacted"
                r.contacted_at = r.last_updated_at = tasks[0].completed_at
            if status in ("booked", "attended", "no_show"):
                r.status, r.booked_at = "booked", r.contacted_at + timedelta(hours=1)
                r.appointment_at = r.booked_at + timedelta(days=rng.randint(1, 5))
                followup_service.cancel_pending_for_referral(db, r.id, "booked")
            if status == "attended":
                r.status, r.attended_at = "attended", r.appointment_at
                r.outcome = rng.choice(["Started metformin, review in 4 weeks", "Lifestyle advice + repeat BP in 2 weeks",
                                        "HbA1c ordered, diagnosis confirmed", "Normal on repeat, discharged to routine care"])
            if status == "no_show":
                r.status = "no_show"
            if status == "declined":
                r.status, r.outcome = "declined", "Prefers own clinic"
                followup_service.cancel_pending_for_referral(db, r.id, "declined")
            r.last_updated_at = max(filter(None, [r.contacted_at, r.booked_at, r.attended_at, r.last_updated_at]))
    # patient-facing outreach already sent for the contacted ones
    db.flush()


# ---------------------------------------------------------------- post-visit loop
def post_visit_scenarios(db, now: datetime, pts: list[Patient]) -> None:
    pool = pts[120:150]
    reasons = ["Malaria", "Hypertension review", "Gastroenteritis", "Asthma exacerbation", "Diabetes review", "Chest infection"]
    for k, p in enumerate(pool):
        days_ago = rng.choice([1, 2, 2, 3, 3, 4])
        v = Visit(patient_id=p.id, visit_type=rng.choice(["inpatient", "outpatient"]), reason=rng.choice(reasons),
                  clinic="General Outpatient", doctor="Dr. Grace Wekesa", started_at=now - timedelta(days=days_ago, hours=5),
                  discharged_at=now - timedelta(days=days_ago), next_appointment_at=now + timedelta(days=rng.randint(4, 12)))
        db.add(v); db.flush()
        tasks = followup_service.plan_post_visit(db, v, actor="system")
        checkin = tasks[0]
        if checkin.due_at <= now and k % 3 != 0:  # most of the due check-ins were sent
            checkin.status, checkin.completed_at = "done", checkin.due_at + timedelta(minutes=5)
            db.add(EngagementLog(patient_id=p.id, channel="sms", direction="outbound", kind="post_visit_checkin", status="delivered",
                                 message=("Habari! Unaendeleaje baada ya kuondoka hospitalini? Jibu 1=Bora 2=Vilevile 3=Mbaya" if p.preferred_language == "sw"
                                          else "Hello! How are you feeling since you left Gura Hospital? Reply 1=Better 2=Same 3=Worse"),
                                 related_type="visit", related_id=v.id, created_at=checkin.completed_at))
            if rng.random() < .7:
                feeling = rng.choices(["better", "same", "worse"], [.6, .25, .15])[0]
                rating = rng.choice([3, 4, 4, 5, 5])
                db.add(EngagementLog(patient_id=p.id, channel="sms", direction="inbound", kind="feedback", status="replied",
                                     related_type="visit", related_id=v.id, created_at=checkin.completed_at + timedelta(hours=2),
                                     payload={"feeling": feeling, "rating": rating},
                                     message={"better": "Nimepata nafuu, asante", "same": "Bado najihisi vilevile", "worse": "Homa imerudi, nina wasiwasi"}[feeling]))
                if feeling == "worse":
                    db.add(FollowupTask(task_type="clinical_callback", patient_id=p.id, visit_id=v.id, channel="call",
                                        due_at=checkin.completed_at + timedelta(hours=2), message_template="clinical_callback"))


# ---------------------------------------------------------------- bookings + slots
def slots_and_bookings(db, now: datetime, named: dict[str, Patient]) -> None:
    clinics = {"General Outpatient": ["Dr. Peter Mutua", "Dr. Grace Wekesa"], "Diabetes Clinic": ["Dr. Achieng Mwangi"],
               "Cardiology Clinic": ["Dr. Harjit Singh"], "Antenatal Clinic": ["Dr. Simran Kaur"], "Chest Clinic": ["Dr. Salim Juma"],
               "Renal Clinic": ["Dr. Priya Shah"]}
    today = now.astimezone(EAT).date()
    for d in range(1, 8):
        day = today + timedelta(days=d)
        if day.weekday() == 6:
            continue
        for clinic, docs in clinics.items():
            for doc in docs:
                for h in range(9, 16):
                    for mm in (0, 30):
                        if rng.random() < .12:
                            continue
                        start = datetime.combine(day, time(h, mm), tzinfo=EAT).astimezone(UTC)
                        db.add(ClinicSlot(clinic=clinic, doctor=doc, starts_at=start, duration_min=30,
                                          booked_by_request_id="walk-in" if rng.random() < .3 else None))
    db.flush()
    nxt = today + timedelta(days=1)
    samples = [
        ("whatsapp", "en", "Hi, I'd like to see a diabetes doctor tomorrow morning. I'm Mary Njeri, 0722 123 456, born 12/05/1975. Sugar has been high.", dict(patient_name="Mary Njeri", phone="+254722123456", dob=date(1975, 5, 12), reason="High blood sugar", clinic="Diabetes Clinic", preferred_date=nxt, preferred_time="morning"), "pending"),
        ("sms", "sw", "Habari, naomba miadi na daktari wa moyo Ijumaa. Naitwa Hassan Ali, 0711 998 877.", dict(patient_name="Hassan Ali", phone="+254711998877", reason="Daktari wa moyo", clinic="Cardiology Clinic", preferred_time=None), "pending"),
        ("voice", "en", "[voice note] uh hi this is Joyce, my baby has a fever since last night can I come in today", dict(patient_name="Joyce", reason="Child with fever since last night", preferred_date=today, urgency="urgent"), "needs_info"),
        ("whatsapp", "sw", "Nataka kuona daktari wa figo wiki ijayo, nimeagizwa na Dr. Shah", dict(reason="Figo - rufaa kutoka kwa Dr. Shah", clinic="Renal Clinic"), "needs_info"),
        ("sms", "en", "Book me for antenatal on Monday 3pm. Linet Chebet 0733445566", dict(patient_name="Linet Chebet", phone="+254733445566", reason="Antenatal visit", clinic="Antenatal Clinic", preferred_time="15:00"), "pending"),
    ]
    for ch, lang, text, f, status in samples:
        missing = [k for k in ("patient_name", "dob", "phone", "reason", "preferred_date", "clinic") if not f.get(k)]
        db.add(BookingRequest(channel=ch, raw_text=text, language=lang, status=status, confidence=round(rng.uniform(.72, .96), 2),
                              missing_fields=missing, urgency=f.pop("urgency", "routine"), extraction={"source": "demo-seed"},
                              created_at=now - timedelta(minutes=rng.randint(5, 600)), **f))
    a = named["amina"]
    slot = db.scalar(select(ClinicSlot).where(ClinicSlot.clinic == "General Outpatient", ClinicSlot.booked_by_request_id.is_(None)).order_by(ClinicSlot.starts_at))
    b = BookingRequest(channel="whatsapp", raw_text="Please book me a review, results follow-up. Amina Wanjiru", language="en", patient_id=a.id,
                       patient_name="Amina Wanjiru", phone=a.phone, dob=a.dob, reason="Review lab results", clinic="General Outpatient",
                       status="confirmed", slot_id=slot.id, confirmed_at=now - timedelta(hours=1), confidence=.93, missing_fields=[],
                       created_at=now - timedelta(hours=2))
    db.add(b); db.flush()
    slot.booked_by_request_id = b.id


def engagement_history(db, now: datetime, named: dict[str, Patient]) -> None:
    a, f = named["amina"], named["fatuma"]
    rows = [
        (a, "sms", "outbound", "lab_update", "Your HbA1c result is ready. Please collect it from: Results desk.", "delivered", 175),
        (f, "sms", "outbound", "lab_update", "Matokeo yako ya Malaria yako tayari. Tafadhali yachukue kutoka: Results desk.", "delivered", 10),
        (a, "whatsapp", "inbound", "lab_update", "Is my full blood count ready? It's been hours", "replied", 120),
    ]
    for p, ch, d, kind, msg, st, ago in rows:
        db.add(EngagementLog(patient_id=p.id, channel=ch, direction=d, kind=kind, message=msg, status=st, created_at=mins_ago(now, ago)))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    Base.metadata.create_all(engine)
    now = datetime.now(UTC).replace(microsecond=0)
    with SessionLocal() as db:
        seed_catalog(db)
        if db.scalar(select(Camp.id).where(Camp.name == CAMP_NAMES[0])):
            if not a.force:
                print("Demo data already present (use --force to rebuild).")
                return
            wipe(db)
        adult_cutoff = date(now.year - 25, now.month, 1)
        pts = db.scalars(select(Patient).where(Patient.dob <= adult_cutoff).order_by(Patient.mrn).limit(160)).all()
        if len(pts) < 160:
            sys.exit("Load the Synthea cohort first: python -I etl/load_subset.py --reset")
        named = lab_scenarios(db, now, pts)
        camp_scenarios(db, now, pts)
        post_visit_scenarios(db, now, pts)
        slots_and_bookings(db, now, named)
        engagement_history(db, now, named)
        audit.record(db, actor="system:seed", action="seed.demo", entity_type="system", detail={"at": now.isoformat()})
        db.commit()
        print("Demo scenarios seeded. Try: GET /labs/lookup?name=Amina Wanjiru | /labs/lookup?name=John Kamau | /dashboard/summary")


if __name__ == "__main__":
    main()
