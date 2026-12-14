"""HMAC signature that makes a prescription tamper-evident."""

import hashlib
import hmac
import json
import os

from fastapi import HTTPException


def _secret() -> bytes:
    secret = os.getenv("SIGNING_SECRET")
    if not secret:
        raise HTTPException(500, "SIGNING_SECRET is not configured")
    return secret.encode()


def sign(rx_id: str, patient_id: int, doctor_id: int, items: list, issued_at: str) -> str:
    payload = json.dumps(
        {"id": rx_id, "patient": patient_id, "doctor": doctor_id, "items": items, "issued_at": issued_at},
        sort_keys=True, separators=(",", ":"),
    )
    return hmac.new(_secret(), payload.encode(), hashlib.sha256).hexdigest()


def matches(signature: str, rx_id: str, patient_id: int, doctor_id: int, items: list, issued_at: str) -> bool:
    """True if `signature` is the HMAC of the given contents (constant-time comparison)."""
    return hmac.compare_digest(sign(rx_id, patient_id, doctor_id, items, issued_at), signature)
