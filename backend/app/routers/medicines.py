"""The clinic formulary: view, add, edit and delete medicines.

These fields drive the safety checks (safety.py), so every change is audited with before and after
values. Delete only archives: old prescriptions keep their medicine names and the history stays.
"""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..auth import current_doctor
from ..db import get_db
from ..models import AuditLog, Doctor, Medicine, active_medicines
from ..schemas import MedicineIn

router = APIRouter(prefix="/api/medicines")


def medicine_dict(m: Medicine) -> dict:
    return {"id": m.id, "name": m.name, "drug_class": m.drug_class, "typical_dose": m.typical_dose,
            "allergy_class": m.allergy_class, "interacts_with": m.interacts_with,
            "pregnancy_safe": m.pregnancy_safe, "min_age": m.min_age}


def _get_or_404(db: Session, medicine_id: int) -> Medicine:
    med = db.get(Medicine, medicine_id)
    if med is None or med.archived_at:
        raise HTTPException(404, "Medicine not found")
    return med


def _audit(db: Session, event: str, doctor: Doctor, med: Medicine, **detail) -> None:
    db.add(AuditLog(event=event, detail={"doctor": doctor.id, "medicine": med.name, **detail}))


@router.get("")
def list_medicines(db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    return [medicine_dict(m) for m in active_medicines(db).order_by(Medicine.name)]


@router.post("", status_code=201)
def add_medicine(body: MedicineIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    med = db.query(Medicine).filter(func.lower(Medicine.name) == body.name.lower()).first()
    if med and not med.archived_at:
        raise HTTPException(409, f"{med.name} is already in the formulary")
    if med is None:
        med = Medicine()
        db.add(med)
    # A deleted medicine with the same name is brought back with the values just entered.
    for field, value in body.model_dump().items():
        setattr(med, field, value)
    med.archived_at = None
    db.flush()
    _audit(db, "medicine_added", doctor, med, data=medicine_dict(med))
    db.commit()
    return medicine_dict(med)


@router.put("/{medicine_id}")
def update_medicine(medicine_id: int, body: MedicineIn, db: Session = Depends(get_db),
                    doctor: Doctor = Depends(current_doctor)):
    med = _get_or_404(db, medicine_id)
    if body.name != med.name:
        raise HTTPException(400, "The name cannot be changed. Delete this medicine and add the new one.")
    before = medicine_dict(med)
    for field, value in body.model_dump().items():
        setattr(med, field, value)
    after = medicine_dict(med)
    changes = {k: {"from": before[k], "to": after[k]} for k in after if before[k] != after[k]}
    _audit(db, "medicine_updated", doctor, med, changes=changes)
    db.commit()
    return after


@router.delete("/{medicine_id}")
def delete_medicine(medicine_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    med = _get_or_404(db, medicine_id)
    med.archived_at = datetime.now(timezone.utc)
    _audit(db, "medicine_archived", doctor, med, data=medicine_dict(med))
    db.commit()
    return {"ok": True}
