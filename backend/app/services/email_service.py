import logging

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

# In-memory test/dev OTP sink keyed by lowercased email
_DEV_OTP_SINK: dict[str, str] = {}


def get_last_dev_otp(email: str) -> str | None:
    """Return the most recent OTP generated in dev/test mode for an email."""
    return _DEV_OTP_SINK.get(email.strip().lower())


async def send_otp_email(email: str, code: str) -> None:
    """Send a 6-digit login OTP via configured provider (Resend or dev console sink)."""
    clean_email = email.strip().lower()
    if settings.environment == "development":
        _DEV_OTP_SINK[clean_email] = code

    if settings.email_provider == "resend" and settings.resend_api_key.strip():
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {settings.resend_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": settings.email_from,
                    "to": [clean_email],
                    "subject": "RescueBite verification code",
                    "text": f"Your RescueBite verification code is {code}. It expires in 10 minutes.",
                },
            )
            resp.raise_for_status()
        return

    logger.info("OTP generated for %s (provider=%s)", clean_email, settings.email_provider)
