"""Fake SMS adapter: simulates delivery locally and never contacts a real carrier."""

from __future__ import annotations

import logging
from uuid import uuid4

from app.messaging.base import SendResult, SmsProviderError

logger = logging.getLogger(__name__)


def mask_number(number: str) -> str:
    """Keep only the last 4 digits so phone numbers never land in application logs."""
    digits = "".join(c for c in number if c.isdigit())
    return f"***{digits[-4:]}" if digits else "***"


class FakeSmsProvider:
    name = "fake"

    def __init__(self, fail: bool = False) -> None:
        self.fail = fail

    def send(self, to: str, body: str, sender: str) -> SendResult:
        if self.fail:
            raise SmsProviderError("Simulated SMS provider failure.")
        provider_message_id = f"fake-{uuid4().hex}"
        # Never log the message body: it may contain PHI.
        logger.info(
            "[fake-sms] delivered %s -> %s (%d chars) id=%s",
            sender,
            mask_number(to),
            len(body),
            provider_message_id,
        )
        return SendResult(provider_message_id=provider_message_id)
