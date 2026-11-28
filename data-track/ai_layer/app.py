"""AI layer HTTP service (port 8020). Talks to the Track B data API (port 8010) over REST only.

    uvicorn ai_layer.app:app --port 8020
"""
from __future__ import annotations

from typing import Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import rag
from .agent import ChatAgent
from .config import live_mode, model_for, settings
from .data_client import DataAPIError, DataClient
from .workflows import Workflows

app = FastAPI(
    title="Gura Hospital - AI layer",
    description=("Claude-powered booking intake, result-status assistant, post-visit check-in and clinician brief. "
                 "Falls back to deterministic rules when no ANTHROPIC_API_KEY is set. Never touches the database - "
                 "uses the data API only."),
    version="0.1.0",
)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

_data = DataClient()
agent = ChatAgent(data=_data)
flows = Workflows(data=_data)


def _guard(x_api_key: str | None = Header(default=None)):
    import os
    key = os.environ.get("AI_API_KEY", "")
    if key and x_api_key != key:
        raise HTTPException(401, "Invalid or missing X-API-Key")


@app.exception_handler(DataAPIError)
async def _data_err(_, exc: DataAPIError):
    from fastapi.responses import JSONResponse
    return JSONResponse(status_code=502 if exc.status >= 500 else exc.status, content={"detail": exc.detail})


Channel = Literal["whatsapp", "sms", "voice", "web", "phone"]


class ChatIn(BaseModel):
    session_id: str = Field(description="Stable per conversation, e.g. the WhatsApp number or a web session id")
    message: str = Field(max_length=2000)
    channel: Channel = "web"
    sender_phone: str | None = None
    language: Literal["en", "sw"] | None = None


class IntakeIn(BaseModel):
    text: str = Field(max_length=4000, description="WhatsApp/SMS text, or the transcript of a voice note (speech-to-text happens upstream)")
    channel: Channel = "whatsapp"
    sender_phone: str | None = None
    language: Literal["en", "sw"] | None = None


class CheckinIn(BaseModel):
    patient_id: str
    text: str = Field(max_length=2000)
    visit_id: str | None = None
    channel: Channel = "sms"


@app.get("/ai/health")
def health():
    return {"status": "ok", "mode": "live" if live_mode() else "rules", "models": {r: model_for(r) for r in ("chat", "extract", "brief")} if live_mode() else None,
            "knowledge_chunks": len(rag.load().docs), "data_api": settings.data_api_url}


@app.post("/ai/chat", dependencies=[Depends(_guard)])
def chat(body: ChatIn):
    """Conversational assistant: lab status, bookings, FAQs, check-ins, emergency safety net."""
    return agent.respond(body.session_id, body.message, body.channel, body.sender_phone, body.language)


@app.post("/ai/booking/intake", dependencies=[Depends(_guard)])
def booking_intake(body: IntakeIn):
    """Free text (EN/SW) -> structured booking request in the data API + the reply to send back."""
    return flows.booking_intake(body.text, body.channel, body.sender_phone, body.language)


@app.post("/ai/checkin/reply", dependencies=[Depends(_guard)])
def checkin_reply(body: CheckinIn):
    """Classify a patient's reply to the post-visit 'how are you feeling?' message, record it, and answer."""
    return flows.checkin_reply(body.patient_id, body.text, body.visit_id, body.channel)


@app.get("/ai/patients/{patient_id}/brief", dependencies=[Depends(_guard)])
def patient_brief(patient_id: str):
    """One-screen clinician brief with a same-name warning ('right patient, right record')."""
    return flows.patient_brief(patient_id)


@app.get("/ai/tests/explain", dependencies=[Depends(_guard)])
def explain_test(q: str):
    r = _data.resolve_test(q)
    return r


@app.get("/ai/knowledge/search", dependencies=[Depends(_guard)])
def knowledge(q: str, k: int = 4):
    return rag.search(q, k)
