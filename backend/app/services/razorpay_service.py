import hashlib
import hmac
import logging
import secrets
from typing import Any

import httpx

from app.config import settings

logger = logging.getLogger(__name__)


class RazorpayConfigurationError(RuntimeError):
    """Raised when live Razorpay checkout is attempted in production without keys."""


def compute_checkout_signature(order_id: str, payment_id: str, secret: str) -> str:
    msg = f"{order_id}|{payment_id}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def verify_checkout_signature(order_id: str, payment_id: str, signature: str) -> bool:
    secret = settings.razorpay_key_secret.strip()
    if not secret:
        if settings.environment == "development":
            secret = "dev_razorpay_test_secret"
        else:
            return False
    expected = compute_checkout_signature(order_id, payment_id, secret)
    return hmac.compare_digest(expected, signature.strip())


def verify_webhook_signature(raw_body: bytes, signature_header: str | None) -> bool:
    secret = settings.razorpay_webhook_secret.strip()
    if not secret:
        if settings.environment == "development":
            secret = "dev_razorpay_webhook_secret"
        else:
            return False
    if not signature_header:
        return False
    expected = hmac.new(secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, signature_header.strip())


async def create_razorpay_order(amount_inr: int, receipt: str) -> dict[str, Any]:
    """Create a Razorpay Order for UPI prepaid checkout (uses test sandbox order in dev when keys are unset)."""
    amount_paise = max(100, int(amount_inr) * 100)
    key_id = settings.razorpay_key_id.strip()
    key_secret = settings.razorpay_key_secret.strip()

    if not key_id or not key_secret:
        if settings.environment != "development":
            raise RazorpayConfigurationError("Razorpay credentials are not configured in production")
        order_id = f"order_dev_{secrets.token_hex(6)}"
        return {
            "id": order_id,
            "amount": amount_paise,
            "currency": "INR",
            "key_id": "rzp_test_dev_sandbox",
            "test_mode": True,
        }

    async with httpx.AsyncClient(timeout=6.0) as client:
        resp = await client.post(
            "https://api.razorpay.com/v1/orders",
            auth=(key_id, key_secret),
            json={
                "amount": amount_paise,
                "currency": "INR",
                "receipt": receipt,
                "payment_capture": 1,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        return {
            "id": data["id"],
            "amount": int(data.get("amount", amount_paise)),
            "currency": str(data.get("currency", "INR")),
            "key_id": key_id,
            "test_mode": key_id.startswith("rzp_test_"),
        }


async def issue_razorpay_refund(payment_id: str | None, amount_inr: int) -> str | None:
    """Trigger automated Razorpay refund on partner rejection or late-webhook expiry."""
    if not payment_id:
        return None
    key_id = settings.razorpay_key_id.strip()
    key_secret = settings.razorpay_key_secret.strip()
    if not key_id or not key_secret:
        if settings.environment == "development":
            return f"rfnd_dev_{secrets.token_hex(5)}"
        logger.error("Cannot issue Razorpay refund for %s: missing credentials", payment_id)
        return None

    try:
        async with httpx.AsyncClient(timeout=6.0) as client:
            resp = await client.post(
                f"https://api.razorpay.com/v1/payments/{payment_id}/refund",
                auth=(key_id, key_secret),
                json={"amount": max(100, int(amount_inr) * 100), "speed": "optimum"},
            )
            resp.raise_for_status()
            return str(resp.json().get("id", ""))
    except Exception as exc:
        logger.error("Razorpay refund failed for %s: %s", payment_id, exc)
        return None
