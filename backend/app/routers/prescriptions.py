"""Issuing and downloading signed prescriptions."""

from datetime import datetime, timezone

from fastapi import APIRouter, Cookie, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from .. import auth, pdf, safety, signing
from ..auth import current_doctor
from ..db import get_db
from ..models import AuditLog, Doctor, Patient, Prescription, active_medicines
from ..schemas import RxIn
from .patients import get_patient_or_404, pdf_url

router = APIRouter(prefix="/api/prescriptions")

ITEM_FIELDS = ("name", "dose", "frequency", "duration", "instructions")


def _validated_items(raw_items: list[dict], patient, db: Session) -> list[dict]:
    """Re-check every medicine server side: the doctor's edits are not trusted either."""
    formulary = {m.name.lower(): m for m in active_medicines(db)}
    items = []
    for raw in raw_items:
        med = formulary.get(str(raw.get("name", "")).lower())
        if not med:
            raise HTTPException(400, f"{raw.get('name')} is not in the formulary")
        if safety.is_blocked(safety.check(med, patient)):
            raise HTTPException(400, f"{med.name} fails safety checks for this patient")
        if not all(str(raw.get(f) or "").strip() for f in ("dose", "frequency", "duration")):
            raise HTTPException(400, f"{med.name} needs a dose, frequency and duration")
        items.append({field: raw.get(field, "") for field in ITEM_FIELDS})
    return items


@router.post("")
def create_prescription(body: RxIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = get_patient_or_404(db, body.patient_id)
    if not (doctor.reg_no and doctor.clinic):
        raise HTTPException(400, "Complete your doctor profile (registration number and clinic) before signing")
    if not body.items:
        raise HTTPException(400, "Prescription has no medicines")
    items = _validated_items(body.items, patient, db)
    rx = Prescription(patient_id=patient.id, doctor_id=doctor.id, complaint=body.complaint,
                      assessments=body.assessments, items=items,
                      issued_at=datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"), signature="")
    db.add(rx)
    db.flush()
    rx.signature = signing.sign(rx.id, patient.id, doctor.id, items, rx.issued_at)
    db.add(AuditLog(event="rx_signed", patient_id=patient.id,
                    detail={"doctor": doctor.id, "rx": rx.id, "items": items, "source": body.source}))
    db.commit()
    return {"id": rx.id, "pdf_url": pdf_url(rx.id)}


@router.get("/{rx_id}/pdf")
def download_pdf(rx_id: str, t: str | None = None, session: str | None = Cookie(default=None),
                 db: Session = Depends(get_db)):
    if not (auth.pdf_token_valid(t, rx_id) or auth.doctor_from_cookie(session, db)):
        raise HTTPException(401, "Not signed in")
    rx = db.get(Prescription, rx_id)
    if not rx:
        raise HTTPException(404, "Not found")
    data = pdf.build(rx, db.get(Doctor, rx.doctor_id), db.get(Patient, rx.patient_id))
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="rx-{rx.id[:8]}.pdf"'})
