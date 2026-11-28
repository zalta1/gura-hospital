import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent

# The Anthropic SDK reads real environment variables, not .env files, so load them here
# (data-track/.env first, then the repo-root .env; neither overrides variables already exported).
try:
    from dotenv import load_dotenv

    for _env in (ROOT / ".env", ROOT.parent / ".env"):
        load_dotenv(_env, override=False)
except ImportError:  # python-dotenv missing: fall back to exported variables only
    pass


class AISettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    # Right-sized models per job. AI_MODEL (if set) forces one model for everything, e.g. AI_MODEL=claude-opus-5-5.
    ai_model: str = ""
    ai_model_chat: str = "claude-sonnet-5-5"
    ai_model_brief: str = "claude-sonnet-5-5"
    ai_model_extract: str = "claude-haiku-5-5"
    ai_chat_effort: str = "low"  # low | medium | high - raise if the assistant seems too terse on hard cases
    # Turn extended reasoning off where the model allows it (Sonnet: between_tools, Haiku: disabled). Faster + cheaper.
    ai_fast_thinking: bool = True
    # auto = live Claude if credentials exist, else deterministic rule-based mode. live / mock force it.
    ai_mode: str = "auto"
    # Server-side refusal fallback (beta). Disable with AI_FALLBACKS=0 on platforms that lack it.
    ai_fallbacks: bool = True

    data_api_url: str = "http://127.0.0.1:8010"
    data_api_key: str = ""
    corpus_path: str = str(ROOT / "data" / "rag" / "corpus.jsonl")
    max_tool_rounds: int = 6


settings = AISettings()


def model_for(role: str) -> str:
    """role: chat | brief | extract"""
    return settings.ai_model or {"chat": settings.ai_model_chat, "brief": settings.ai_model_brief,
                                 "extract": settings.ai_model_extract}[role]


def have_credentials() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def live_mode() -> bool:
    if settings.ai_mode == "live":
        return True
    if settings.ai_mode == "mock":
        return False
    return have_credentials()
