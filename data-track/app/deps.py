from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db

__all__ = ["Actor", "get_actor", "get_db", "Session", "Depends"]


@dataclass
class Actor:
    name: str
    role: str | None


def get_actor(
    x_api_key: str | None = Header(default=None),
    x_actor: str = Header(default="anonymous"),
    x_role: str | None = Header(default=None),
) -> Actor:
    """Identity for the audit trail.

    Callers send `X-Actor: staff:reception-1` / `ai:claude` / `patient:web` and optionally
    `X-Role`. If API_KEY is set in the environment, `X-API-Key` must match.
    """
    if settings.api_key and x_api_key != settings.api_key:
        raise HTTPException(401, "Invalid or missing X-API-Key")
    return Actor(name=x_actor[:80], role=x_role)
