"""Thin Claude wrapper. Everything model-specific lives here.

Right-sized models per job (override any of them in .env):
  chat    claude-sonnet-5-5   multi-step tool use + identity rules need real judgment, but not Opus
  brief   claude-sonnet-5-5   clinician-facing summary
  extract claude-haiku-5-5    booking extraction + check-in classification: schema-constrained, high volume

Speed/cost levers (all measured with scripts/bench_models.py):
* thinking: Sonnet 5.5 cannot disable thinking (400) - `between_tools` is its "off" switch; Haiku 5.5 may disable it
  at effort <= high. Extraction/classification use it off; chat keeps `between_tools` (reasoning only between tool calls).
* effort: `low` for extraction, `low` for chat by default (AI_CHAT_EFFORT to change).
* No forced tool_choice (400 on Sonnet 5.5 / Opus 5.5); structured outputs via output_config.format.
* Server-side refusal fallback (beta) is sent for models that support it; Haiku 5.5 has none. If a tuned request is
  rejected (400), we retry once with a minimal request instead of failing the patient.
* A refusal is surfaced as LLMRefusal; callers degrade to the rule-based path or a safe reply.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from .config import model_for, settings

log = logging.getLogger("ai.llm")
FALLBACK_BETA = "server-side-fallback-2026-07-01"


class LLMRefusal(RuntimeError):
    pass


def _is_haiku(model: str) -> bool:
    return "haiku" in model


def _thinking_param(model: str, role: str) -> dict | None:
    """Return the `thinking` value to send, or None to omit it."""
    if not settings.ai_fast_thinking:
        return None
    if _is_haiku(model):
        return {"type": "disabled"} if role == "extract" else None
    if "sonnet-5-5" in model:
        return {"type": "between_tools"}  # Sonnet 5.5's way to turn thinking off ({"type":"disabled"} is a 400)
    return None  # Opus/Fable: thinking is always on; control depth with effort


class LLM:
    def __init__(self, client: Any | None = None):
        self._client = client

    @property
    def client(self):
        if self._client is None:
            import anthropic  # imported lazily so mock mode works without credentials

            self._client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY / auth profile
        return self._client

    def _send(self, kw: dict, *, fallbacks: bool):
        if fallbacks:
            return self.client.beta.messages.create(betas=[FALLBACK_BETA], fallbacks="default", **kw)
        return self.client.messages.create(**kw)

    def create(self, role: str = "chat", **kw):
        model = kw.setdefault("model", model_for(role))
        thinking = _thinking_param(model, role)
        tuned = dict(kw)
        if thinking and "thinking" not in tuned:
            tuned["thinking"] = thinking
        use_fallbacks = settings.ai_fallbacks and not _is_haiku(model)
        try:
            resp = self._send(tuned, fallbacks=use_fallbacks)
        except Exception as e:  # noqa: BLE001
            status = getattr(e, "status_code", None)
            if status != 400 or (tuned == kw and not use_fallbacks):
                raise
            # A tuning knob this model/account rejects must not take the patient down: retry minimal.
            log.warning("tuned request rejected (%s); retrying minimal: %s", model, str(e)[:200])
            resp = self._send(kw, fallbacks=False)
        if getattr(resp, "stop_reason", None) == "refusal":
            raise LLMRefusal(getattr(getattr(resp, "stop_details", None), "category", None) or "refusal")
        return resp

    def json_call(self, system: str, user: str, schema: dict, *, effort: str = "low", max_tokens: int = 2000,
                  role: str = "extract") -> dict:
        """Single structured-output call; returns the parsed JSON object."""
        resp = self.create(
            role=role, max_tokens=max_tokens, system=system,
            messages=[{"role": "user", "content": user}],
            output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        )
        text = next(b.text for b in resp.content if b.type == "text")
        return json.loads(text)

    def text_call(self, system: str, user: str, *, effort: str = "low", max_tokens: int = 3000, role: str = "brief") -> str:
        resp = self.create(role=role, max_tokens=max_tokens, system=system, messages=[{"role": "user", "content": user}],
                           output_config={"effort": effort})
        return "".join(b.text for b in resp.content if b.type == "text").strip()


def nullable(t: str, **extra) -> dict:
    return {"anyOf": [{"type": t, **extra}, {"type": "null"}]}
