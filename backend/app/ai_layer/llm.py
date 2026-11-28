# Ported from xtensionlabs data-track/ai_layer/llm.py (branch brian-terer, 3537ce9), rewritten over httpx
# (no anthropic SDK dependency in the main backend).
"""Thin Claude client. Everything model-specific lives here.

* Model per job from config.model_for (extract -> Haiku, chat/brief -> Sonnet).
* Structured output via output_config.format (json_schema). If a tuned request is rejected (400),
  retry once with a minimal request and pull the JSON object out of the text.
* stop_reason == "refusal" -> LLMRefusal. Any other failure -> LLMError.
* Callers catch both and fall back to the deterministic rules. mock mode never reaches here.
* The API key is never logged or returned.
"""
from __future__ import annotations

import json
import logging
from typing import Any

import httpx

from . import config

log = logging.getLogger("ai_layer.llm")
ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
ANTHROPIC_VERSION = "2023-06-01"


class LLMError(RuntimeError):
    pass


class LLMRefusal(LLMError):
    pass


def nullable(t: str, **extra) -> dict:
    return {"anyOf": [{"type": t, **extra}, {"type": "null"}]}


def _thinking_param(model: str, role: str) -> dict | None:
    if not config.fast_thinking():
        return None
    if "haiku" in model:
        return {"type": "disabled"} if role == "extract" else None
    if "sonnet-5-5" in model:
        return {"type": "between_tools"}  # Sonnet 5.5's "off" switch ({"type":"disabled"} is a 400)
    return None


def extract_json(text: str) -> dict:
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end <= start:
        raise LLMError("no JSON object in response")
    data = json.loads(text[start : end + 1])
    if not isinstance(data, dict):
        raise LLMError("JSON is not an object")
    return data


class LLM:
    """Pass `transport` (callable(json_body) -> response dict) in tests; default posts with httpx."""

    def __init__(self, transport=None):
        self._transport = transport

    def _post(self, body: dict) -> dict:
        if self._transport is not None:
            return self._transport(body)
        if not config.live_mode():
            raise LLMError("live mode disabled")
        resp = httpx.post(
            ANTHROPIC_URL,
            headers={"x-api-key": config.api_key(), "anthropic-version": ANTHROPIC_VERSION,
                     "content-type": "application/json"},
            json=body,
            timeout=config.timeout_seconds(),
        )
        if resp.status_code == 400:
            raise _BadRequest()
        resp.raise_for_status()
        return resp.json()

    def create(self, role: str, system: str, user: str, *, max_tokens: int = 1500,
               output_config: dict | None = None) -> dict:
        model = config.model_for(role)
        minimal = {"model": model, "max_tokens": max_tokens, "system": system,
                   "messages": [{"role": "user", "content": user}]}
        tuned = dict(minimal)
        thinking = _thinking_param(model, role)
        if thinking:
            tuned["thinking"] = thinking
        if output_config:
            tuned["output_config"] = output_config
        try:
            try:
                data = self._post(tuned)
            except _BadRequest:
                if tuned == minimal:
                    raise LLMError("bad request")
                log.warning("tuned request rejected (%s); retrying minimal", model)
                data = self._post(minimal)
        except LLMError:
            raise
        except _BadRequest:
            raise LLMError("bad request")
        except Exception as exc:  # noqa: BLE001 - only the type: messages could carry headers
            raise LLMError(type(exc).__name__) from None
        if data.get("stop_reason") == "refusal":
            raise LLMRefusal((data.get("stop_details") or {}).get("category") or "refusal")
        return data

    @staticmethod
    def _text(data: dict) -> str:
        return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text").strip()

    def json_call(self, system: str, user: str, schema: dict, *, role: str = "extract", effort: str = "low",
                  max_tokens: int = 1500) -> dict:
        system = f"{system}\n\nReply with ONLY a JSON object matching this schema: {json.dumps(schema)}"
        data = self.create(role, system, user, max_tokens=max_tokens,
                           output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}})
        try:
            return extract_json(self._text(data))
        except (ValueError, LLMError) as exc:
            raise LLMError(f"bad JSON: {type(exc).__name__}") from None

    def text_call(self, system: str, user: str, *, role: str = "brief", effort: str = "low",
                  max_tokens: int = 2000) -> str:
        return self._text(self.create(role, system, user, max_tokens=max_tokens, output_config={"effort": effort}))


class _BadRequest(Exception):
    pass


def default_llm(llm: Any | None = None) -> LLM:
    return llm or LLM()
