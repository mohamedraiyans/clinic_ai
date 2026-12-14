"""Patient records and visit history."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import auth
from ..auth import current_doctor
from ..db import get_db
from ..models import AuditLog, Doctor, Patient, Prescription
from ..schemas import PatientIn

router = APIRouter(prefix="/api/patients")


def patient_dict(p: Patient) -> dict:
    return {"id": p.id, "name": p.name, "age": p.age, "sex": p.sex, "weight_kg": p.weight_kg,
            "pregnant": p.pregnant, "allergies": p.allergies, "conditions": p.conditions,
            "current_meds": p.current_meds}


def recent_visits(db: Session, patient_id: int, limit: int = 50) -> list[Prescription]:
    return (db.query(Prescription).filter(Prescription.patient_id == patient_id)
            .order_by(Prescription.created_at.desc()).limit(limit).all())


def pdf_url(rx_id: str) -> str:
    return f"/api/prescriptions/{rx_id}/pdf?t={auth.pdf_token(rx_id)}"


def get_patient_or_404(db: Session, patient_id: int) -> Patient:
    patient = db.get(Patient, patient_id)
    if not patient:
        raise HTTPException(404, "Patient not found")
    return patient


@router.get("")
def list_patients(db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    return [patient_dict(p) for p in db.query(Patient).order_by(Patient.name)]


@router.post("", status_code=201)
def create_patient(body: PatientIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = Patient(**body.model_dump(), created_by=doctor.id)
    db.add(patient)
    db.flush()
    db.add(AuditLog(event="patient_created", patient_id=patient.id,
                    detail={"doctor": doctor.id, "data": patient_dict(patient)}))
    db.commit()
    return patient_dict(patient)


@router.put("/{patient_id}")
def update_patient(patient_id: int, body: PatientIn, db: Session = Depends(get_db),
                   doctor: Doctor = Depends(current_doctor)):
    patient = get_patient_or_404(db, patient_id)
    before = patient_dict(patient)
    for field, value in body.model_dump().items():
        setattr(patient, field, value)
    patient.updated_at = datetime.now(timezone.utc)
    after = patient_dict(patient)
    changes = {k: {"from": before[k], "to": after[k]} for k in after if before[k] != after[k]}
    db.add(AuditLog(event="patient_updated", patient_id=patient.id,
                    detail={"doctor": doctor.id, "changes": changes}))
    db.commit()
    return after


@router.get("/{patient_id}/history")
def history(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    get_patient_or_404(db, patient_id)
    doctor_names = {d.id: d.name for d in db.query(Doctor)}
    db.add(AuditLog(event="history_viewed", patient_id=patient_id, detail={"doctor": doctor.id}))
    db.commit()
    return [{"id": r.id, "issued_at": r.issued_at, "doctor": doctor_names.get(r.doctor_id, ""),
             "complaint": r.complaint, "assessments": r.assessments, "items": r.items,
             "pdf_url": pdf_url(r.id)} for r in recent_visits(db, patient_id)]
