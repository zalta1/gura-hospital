# Ported from xtensionlabs data-track/ai_layer/config.py (branch brian-terer, 3537ce9).
"""AI-layer config: mode switch + right-sized model per job.

Read from the process environment at call time (so tests can monkeypatch it) - no second
Settings class, no .env loading here (app.core.config already owns that).

  GURA_AI_MODE      auto (default: live if ANTHROPIC_API_KEY set, else rules) | live | mock (rules only, never network)
  AI_MODEL          forces one model for every job (optional)
  AI_MODEL_CHAT     default claude-sonnet-5-5   (multi-step judgment)
  AI_MODEL_BRIEF    default claude-sonnet-5-5   (clinician-facing summary)
  AI_MODEL_EXTRACT  default claude-haiku-5-5    (booking extraction / check-in classification: schema-bound, high volume)
  AI_FAST_THINKING  default 1 - turn extended reasoning off where the model allows it
  AI_TIMEOUT_SECONDS default 8
"""
from __future__ import annotations

import os

MODES = ("auto", "live", "mock")
DEFAULT_MODELS = {
    "chat": "claude-sonnet-5-5",
    "brief": "claude-sonnet-5-5",
    "extract": "claude-haiku-5-5",
}


def _env(name: str, default: str = "") -> str:
    return (os.environ.get(name) or "").strip() or default


def ai_mode() -> str:
    mode = _env("GURA_AI_MODE", _env("AI_MODE", "auto")).lower()
    return mode if mode in MODES else "auto"


def api_key() -> str:
    """Never log or return this."""
    return _env("ANTHROPIC_API_KEY")


def have_credentials() -> bool:
    return bool(api_key())


def live_mode() -> bool:
    """True if a model call may be attempted. mock never calls the network; live still needs a key."""
    mode = ai_mode()
    if mode == "mock":
        return False
    return have_credentials()


def model_for(role: str) -> str:
    """role: chat | brief | extract"""
    forced = _env("AI_MODEL")
    if forced:
        return forced
    return _env(f"AI_MODEL_{role.upper()}", DEFAULT_MODELS.get(role, DEFAULT_MODELS["chat"]))


def fast_thinking() -> bool:
    return _env("AI_FAST_THINKING", "1").lower() not in ("0", "false", "no", "off")


def timeout_seconds() -> float:
    try:
        return float(_env("AI_TIMEOUT_SECONDS", "8"))
    except ValueError:
        return 8.0
