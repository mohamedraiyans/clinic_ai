"""Public prescription verification (the QR code target).

Public on purpose, so it must never reveal who the patient is. Everything interpolated into
HTML goes through `html.escape`.
"""

from html import escape
from pathlib import Path

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from .. import signing
from ..db import get_db
from ..models import Doctor, Prescription

router = APIRouter()

_CSS = (Path(__file__).resolve().parent.parent / "templates" / "verify.css").read_text(encoding="utf-8")


def check_signature(rx_id: str, db: Session) -> tuple[bool, Prescription | None, Doctor | None]:
    """Returns (valid, rx, doctor). A prescription is valid only if its stored signature matches
    a fresh HMAC over the stored contents, so any edit to the database row breaks it."""
    rx = db.get(Prescription, rx_id)
    if not rx:
        return False, None, None
    valid = signing.matches(rx.signature, rx.id, rx.patient_id, rx.doctor_id, rx.items, rx.issued_at)
    return valid, rx, db.get(Doctor, rx.doctor_id)


@router.get("/api/verify/{rx_id}")
def verify(rx_id: str, db: Session = Depends(get_db)):
    """Machine-readable result. Reveals no patient identity."""
    valid, rx, doctor = check_signature(rx_id, db)
    if not rx:
        return {"valid": False}
    return {"valid": valid, "issued_at": rx.issued_at, "doctor": doctor.name, "reg_no": doctor.reg_no}


def _render_result(valid: bool, rx: Prescription | None, doctor: Doctor | None) -> str:
    if not rx:
        return ('<div class="badge bad">Prescription not found</div>'
                "<p>No prescription with this ID exists. Do not dispense it.</p>")
    if not valid:
        return ('<div class="badge bad">Not valid: contents do not match the signature</div>'
                "<p>This prescription may have been altered. Do not dispense it. Contact the issuing clinic.</p>")
    medicines = "".join(
        f"<li><b>{escape(i.get('name', ''))}</b>, {escape(i.get('dose', ''))}, "
        f"{escape(i.get('frequency', ''))}, {escape(i.get('duration', ''))}</li>" for i in rx.items)
    return ('<div class="badge ok">Authentic prescription</div>'
            f"<dl><dt>Doctor</dt><dd>{escape(doctor.name)}</dd>"
            f"<dt>Registration</dt><dd>{escape(doctor.reg_no)}</dd>"
            f"<dt>Clinic</dt><dd>{escape(doctor.clinic)}</dd>"
            f"<dt>Issued</dt><dd>{escape(rx.issued_at)}</dd></dl>"
            f"<h2>Prescribed</h2><ul>{medicines}</ul>"
            "<p><small>The signature matches the stored prescription. Patient details are not shown "
            "here; check them on the printed copy.</small></p>")


@router.get("/verify/{rx_id}", response_class=HTMLResponse)
def verify_page(rx_id: str, db: Session = Depends(get_db)):
    """Shows who issued the prescription and what was prescribed, but not who it was for."""
    body = _render_result(*check_signature(rx_id, db))
    page = ('<!doctype html><html lang="en"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            f"<title>Verify prescription</title><style>{_CSS}</style></head>"
            f'<body><div class="card">{body}</div></body></html>')
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})
