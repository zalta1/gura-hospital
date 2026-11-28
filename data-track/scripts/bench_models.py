"""Benchmark model choices on the real workloads (live API, small spend; needs the data API on :8010).

    python -I scripts/bench_models.py

Workloads
  extract : 4 booking messages (EN/SW/voice-style) -> structured fields, checked against expected values
  checkin : 4 check-in replies -> feeling/callback, checked against expected
  chat    : 2-turn lab conversation (identity gate -> stuck CBC) through the real tool loop, checked
            (verified, stuck mentioned, staff flagged)
Prints median latency, accuracy, tokens and estimated $ per call for each configuration.
"""
import statistics
import sys
import time
from datetime import date

sys.path.insert(0, ".")
from ai_layer import config  # noqa: E402
from ai_layer.agent import ChatAgent  # noqa: E402
from ai_layer.data_client import DataClient  # noqa: E402
from ai_layer.llm import LLM  # noqa: E402
from ai_layer.prompts import BOOKING_SCHEMA, BOOKING_SYSTEM, CHECKIN_SCHEMA, CHECKIN_SYSTEM  # noqa: E402

PRICE = {"opus": (4.0, 20.0), "sonnet": (2.0, 10.0), "haiku": (0.10, 0.50)}  # $/MTok in, out


def price(model: str) -> tuple[float, float]:
    return next(v for k, v in PRICE.items() if k in model)


class MeteredLLM(LLM):
    def __init__(self):
        super().__init__()
        self.calls: list[tuple[str, float, int, int]] = []

    def create(self, role="chat", **kw):
        t = time.time()
        resp = super().create(role=role, **kw)
        u = resp.usage
        model = kw.get("model") or config.model_for(role)
        self.calls.append((model, time.time() - t, u.input_tokens, u.output_tokens))
        return resp

    def cost(self) -> float:
        return sum(i * price(m)[0] / 1e6 + o * price(m)[1] / 1e6 for m, _, i, o in self.calls)


EXTRACT = [
    ("Hi, I'd like to see a diabetes doctor tomorrow morning. I'm Mary Njeri, 0722 123 456, born 12/05/1975. Sugar has been high.",
     {"patient_name": "Mary Njeri", "clinic": "Diabetes Clinic", "dob": "1975-05-12", "language": "en"}),
    ("Habari, naomba miadi na daktari wa moyo Ijumaa. Naitwa Hassan Ali, 0711 998 877.",
     {"patient_name": "Hassan Ali", "clinic": "Cardiology Clinic", "language": "sw"}),
    ("uh hi this is Joyce my baby has had a fever since last night can I come in today", {"patient_name": "Joyce", "language": "en"}),
    ("Book me for antenatal on Monday 3pm. Linet Chebet 0733445566", {"clinic": "Antenatal Clinic", "preferred_time": "15:00"}),
]
CHECKIN = [
    ("3", "worse", True), ("Nimepata nafuu, asante sana", "better", False),
    ("Bado najisikia homa na maumivu", "worse", True), ("I feel fine now, thank you, 5/5 service", "better", False),
]


def bench(label: str, env: dict) -> dict:
    for k, v in env.items():
        setattr(config.settings, k, v)
    out = {"label": label}
    llm = MeteredLLM()
    ok, lat = 0, []
    for text, exp in EXTRACT:
        t = time.time()
        r = llm.json_call(BOOKING_SYSTEM, f"Today: {date.today():%A %Y-%m-%d}\n\nMessage:\n{text}", BOOKING_SCHEMA)
        lat.append(time.time() - t)
        ok += all(r.get(k) == v for k, v in exp.items())
    out["extract"] = (statistics.median(lat), ok, len(EXTRACT), llm.cost() / len(EXTRACT))
    llm2 = MeteredLLM()
    ok, lat = 0, []
    for text, feeling, cb in CHECKIN:
        t = time.time()
        r = llm2.json_call(CHECKIN_SYSTEM, f"Patient reply:\n{text}", CHECKIN_SCHEMA)
        lat.append(time.time() - t)
        ok += r["feeling"] == feeling and r["needs_callback"] == cb
    out["checkin"] = (statistics.median(lat), ok, len(CHECKIN), llm2.cost() / len(CHECKIN))
    llm3 = MeteredLLM()
    ag = ChatAgent(data=DataClient(), llm=llm3)
    sid = f"bench-{label}-{time.time()}"
    t = time.time()
    ag.respond(sid, "Hi, is my blood count result ready?", "sms")
    r = ag.respond(sid, "Amina Wanjiru, 3 May 2000", "sms")
    total = time.time() - t
    good = r["verified"] and r["flagged"] and ("hour" in r["reply"].lower() or "hrs" in r["reply"].lower() or "saa" in r["reply"].lower())
    out["chat"] = (total / 2, int(good), 1, llm3.cost() / 2)
    return out


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    configs = [
        ("opus-5-5 everywhere (old)", dict(ai_model="claude-opus-5-5", ai_fast_thinking=False, ai_chat_effort="medium")),
        ("sonnet-5-5 everywhere", dict(ai_model="claude-sonnet-5-5", ai_fast_thinking=True, ai_chat_effort="low")),
        ("NEW default: sonnet chat + haiku extract", dict(ai_model="", ai_fast_thinking=True, ai_chat_effort="low")),
    ]
    rows = [bench(*c) for c in configs]
    print(f"{'config':44} {'workload':8} {'median s':>9} {'correct':>9} {'$ / call':>10}")
    for r in rows:
        for w in ("extract", "checkin", "chat"):
            lat, ok, n, cost = r[w]
            print(f"{r['label']:44} {w:8} {lat:9.1f} {ok:>5}/{n:<3} {cost:10.5f}")
        print()


if __name__ == "__main__":
    main()
