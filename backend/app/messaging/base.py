"""Minimal SMS provider interface. Real providers (Africa's Talking, Twilio, WhatsApp) implement this."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


class SmsProviderError(Exception):
    """Raised by a provider when a message could not be handed to the carrier."""


@dataclass(frozen=True)
class SendResult:
    provider_message_id: str


class SmsProvider(Protocol):
    name: str

    def send(self, to: str, body: str, sender: str) -> SendResult:
        """Deliver one message. Raise SmsProviderError (or any exception) on failure."""
        ...
