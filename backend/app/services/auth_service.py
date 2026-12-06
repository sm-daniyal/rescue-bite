import base64
import hashlib
import hmac
import json
import secrets
from typing import Any, Optional

from app.config import settings


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment + padding)


def hash_secret(secret: str) -> str:
    """Hash a passcode or OTP with a random 16-byte salt using PBKDF2-HMAC-SHA256."""
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 120_000)
    return f"pbkdf2_sha256${_b64url_encode(salt)}${_b64url_encode(digest)}"


def verify_secret(secret: str, stored_hash: Optional[str]) -> bool:
    """Constant-time verification against a stored PBKDF2-HMAC-SHA256 hash."""
    if not stored_hash or not stored_hash.startswith("pbkdf2_sha256$"):
        return False
    try:
        _, salt_b64, digest_b64 = stored_hash.split("$", 2)
        salt = _b64url_decode(salt_b64)
        expected = _b64url_decode(digest_b64)
    except Exception:
        return False

    actual = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 120_000)
    return hmac.compare_digest(actual, expected)


def create_jwt(claims: dict[str, Any], expires_hours: Optional[int] = None) -> str:
    """Sign an HS256 JWT token using stdlib cryptography."""
    from time import time

    now_ts = int(time())
    ttl = (expires_hours if expires_hours is not None else settings.jwt_expire_hours) * 3600
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {**claims, "iat": now_ts, "exp": now_ts + ttl}

    h_seg = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_seg = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_seg}.{p_seg}".encode("ascii")
    sig = hmac.new(settings.jwt_secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{h_seg}.{p_seg}.{_b64url_encode(sig)}"


def verify_jwt(token: str) -> Optional[dict[str, Any]]:
    """Verify an HS256 JWT signature and expiration timestamp."""
    from time import time

    if not token or token.count(".") != 2:
        return None
    try:
        h_seg, p_seg, s_seg = token.split(".")
        signing_input = f"{h_seg}.{p_seg}".encode("ascii")
        expected_sig = hmac.new(settings.jwt_secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
        actual_sig = _b64url_decode(s_seg)
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
        payload = json.loads(_b64url_decode(p_seg).decode("utf-8"))
        if not isinstance(payload, dict):
            return None
        exp = payload.get("exp")
        if not isinstance(exp, (int, float)) or int(time()) >= int(exp):
            return None
        return payload
    except Exception:
        return None
