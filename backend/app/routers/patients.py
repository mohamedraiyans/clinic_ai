"""Patient records and visit history."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import auth, safety
from ..auth import current_doctor
from ..db import get_db
from ..models import AuditLog, Doctor, Medicine, Patient, Prescription, active_medicines, active_patient
from ..schemas import AssignIn, PatientIn

router = APIRouter(prefix="/api/patients")


def patient_dict(p: Patient) -> dict:
    return {"id": p.id, "name": p.name, "age": p.age, "sex": p.sex, "weight_kg": p.weight_kg,
            "pregnant": p.pregnant, "allergies": p.allergies, "conditions": p.conditions,
            "current_meds": p.current_meds}


def doctor_names(db: Session) -> dict[int, str]:
    return {d.id: d.name for d in db.query(Doctor)}


def patient_out(p: Patient, names: dict[int, str]) -> dict:
    """What the screen gets. patient_dict stays free of this: it feeds the AI prompt and the audit diffs."""
    return {**patient_dict(p), "assigned_to": p.assigned_to, "assigned_to_name": names.get(p.assigned_to)}


def recent_visits(db: Session, patient_id: int, limit: int = 50) -> list[Prescription]:
    return (db.query(Prescription).filter(Prescription.patient_id == patient_id)
            .order_by(Prescription.created_at.desc()).limit(limit).all())


def pdf_url(rx_id: str) -> str:
    return f"/api/prescriptions/{rx_id}/pdf?t={auth.pdf_token(rx_id)}"


def get_patient_or_404(db: Session, patient_id: int) -> Patient:
    patient = active_patient(db, patient_id)
    if not patient:
        raise HTTPException(404, "Patient not found")
    return patient


@router.get("")
def list_patients(db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    names = doctor_names(db)
    return [patient_out(p, names) for p in db.query(Patient).filter(Patient.archived_at.is_(None)).order_by(Patient.name)]


@router.post("", status_code=201)
def create_patient(body: PatientIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = Patient(**body.model_dump(), created_by=doctor.id, assigned_to=doctor.id)
    db.add(patient)
    db.flush()
    db.add(AuditLog(event="patient_created", patient_id=patient.id,
                    detail={"doctor": doctor.id, "data": patient_dict(patient)}))
    db.commit()
    return patient_out(patient, doctor_names(db))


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
    return patient_out(patient, doctor_names(db))


@router.delete("/{patient_id}")
def delete_patient(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    """Archive: hidden from lists and from the AI, while signed prescriptions stay valid."""
    patient = get_patient_or_404(db, patient_id)
    patient.archived_at = datetime.now(timezone.utc)
    db.add(AuditLog(event="patient_archived", patient_id=patient.id,
                    detail={"doctor": doctor.id, "data": patient_dict(patient)}))
    db.commit()
    return {"ok": True}


@router.put("/{patient_id}/assignment")
def assign_patient(patient_id: int, body: AssignIn, db: Session = Depends(get_db),
                   doctor: Doctor = Depends(current_doctor)):
    """Hand a patient to a doctor. Allowed: the current owner, any admin, or anyone if nobody active owns them."""
    patient = get_patient_or_404(db, patient_id)
    owner = db.get(Doctor, patient.assigned_to) if patient.assigned_to else None
    owner_active = owner is not None and owner.archived_at is None
    if owner_active and owner.id != doctor.id and doctor.role != "admin":
        raise HTTPException(403, "Only the assigned doctor or an admin can reassign this patient")
    target = db.get(Doctor, body.doctor_id)
    if target is None or target.email is None or target.archived_at is not None:
        raise HTTPException(400, "Choose an active doctor")
    previous, patient.assigned_to = patient.assigned_to, target.id
    db.add(AuditLog(event="patient_assigned", patient_id=patient.id,
                    detail={"by": doctor.id, "from": previous, "to": target.id}))
    db.commit()
    return patient_out(patient, doctor_names(db))


@router.get("/{patient_id}/care-team")
def care_team(patient_id: int, db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    """Who is responsible, who signed prescriptions for this patient, and who opened the record."""
    patient = get_patient_or_404(db, patient_id)
    names = doctor_names(db)
    treated = (db.query(Prescription.doctor_id, func.count(), func.max(Prescription.created_at))
               .filter(Prescription.patient_id == patient.id).group_by(Prescription.doctor_id).all())
    viewed: dict[int, dict] = {}
    for e in (db.query(AuditLog).filter(AuditLog.event == "history_viewed", AuditLog.patient_id == patient.id)
              .order_by(AuditLog.id.desc()).limit(2000)):
        did = (e.detail or {}).get("doctor")
        if did is None:
            continue
        row = viewed.setdefault(did, {"doctor_id": did, "doctor": names.get(did, "Unknown"), "times": 0, "last_at": e.at})
        row["times"] += 1
    by_recent = lambda rows: sorted(rows, key=lambda r: r["last_at"], reverse=True)  # noqa: E731
    return {
        "assigned": {"id": patient.assigned_to, "name": names.get(patient.assigned_to)} if patient.assigned_to else None,
        "treated": by_recent([{"doctor_id": d, "doctor": names.get(d, "Unknown"), "visits": n, "last_at": last}
                              for d, n, last in treated]),
        "viewed": by_recent(list(viewed.values())),
    }


@router.get("/{patient_id}/formulary")
def formulary(patient_id: int, db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    """Every formulary medicine with this patient's safety verdict, for the doctor's "add medicine" picker."""
    patient = get_patient_or_404(db, patient_id)
    out = []
    for med in active_medicines(db).order_by(Medicine.name):
        warnings = safety.check(med, patient)
        out.append({"name": med.name, "typical_dose": med.typical_dose,
                    "blocked": safety.is_blocked(warnings), "warnings": warnings})
    return out


@router.get("/{patient_id}/history")
def history(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    get_patient_or_404(db, patient_id)
    doctor_names = {d.id: d.name for d in db.query(Doctor)}
    db.add(AuditLog(event="history_viewed", patient_id=patient_id, detail={"doctor": doctor.id}))
    db.commit()
    return [{"id": r.id, "issued_at": r.issued_at, "doctor": doctor_names.get(r.doctor_id, ""),
             "complaint": r.complaint, "assessments": r.assessments, "items": r.items,
             "pdf_url": pdf_url(r.id)} for r in recent_visits(db, patient_id)]
