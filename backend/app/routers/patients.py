"""Patient records and visit history."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.orm import Session

from .. import auth, safety
from ..auth import current_admin, current_doctor
from ..db import get_db
from ..models import (AuditLog, Doctor, Medicine, Patient, PatientDoctor, Prescription, active_medicines,
                      active_patient)
from ..schemas import AssignIn, PatientIn

router = APIRouter(prefix="/api/patients")


def patient_dict(p: Patient) -> dict:
    return {"id": p.id, "name": p.name, "age": p.age, "sex": p.sex, "weight_kg": p.weight_kg,
            "pregnant": p.pregnant, "allergies": p.allergies, "conditions": p.conditions,
            "current_meds": p.current_meds}


def doctor_names(db: Session) -> dict[int, str]:
    return {d.id: d.name for d in db.query(Doctor)}


def assigned_doctors(db: Session, patient_ids: list[int] | None = None) -> dict[int, list[dict]]:
    """patient id -> its assigned doctors (active ones only), by name."""
    q = (db.query(PatientDoctor.patient_id, Doctor.id, Doctor.name)
         .join(Doctor, Doctor.id == PatientDoctor.doctor_id).filter(Doctor.archived_at.is_(None)))
    if patient_ids is not None:
        q = q.filter(PatientDoctor.patient_id.in_(patient_ids))
    out: dict[int, list[dict]] = {}
    for patient_id, doctor_id, name in q.order_by(Doctor.name):
        out.setdefault(patient_id, []).append({"id": doctor_id, "name": name})
    return out


def patient_out(p: Patient, assigned: dict[int, list[dict]]) -> dict:
    """What the screen gets. patient_dict stays free of this: it feeds the AI prompt and the audit diffs."""
    return {**patient_dict(p), "doctors": assigned.get(p.id, [])}


def assign_doctor(db: Session, patient_id: int, doctor_id: int, by: int) -> bool:
    if db.get(PatientDoctor, (patient_id, doctor_id)):
        return False
    db.add(PatientDoctor(patient_id=patient_id, doctor_id=doctor_id, assigned_by=by))
    return True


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
    assigned = assigned_doctors(db)
    return [patient_out(p, assigned) for p in db.query(Patient).filter(Patient.archived_at.is_(None)).order_by(Patient.name)]


@router.post("", status_code=201)
def create_patient(body: PatientIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = Patient(**body.model_dump(), created_by=doctor.id)
    db.add(patient)
    db.flush()
    assign_doctor(db, patient.id, doctor.id, by=doctor.id)   # a doctor's new patient is theirs from the start
    db.add(AuditLog(event="patient_created", patient_id=patient.id,
                    detail={"doctor": doctor.id, "data": patient_dict(patient)}))
    db.commit()
    return patient_out(patient, assigned_doctors(db, [patient.id]))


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
    return patient_out(patient, assigned_doctors(db, [patient.id]))


@router.delete("/{patient_id}")
def delete_patient(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    """Archive: hidden from lists and from the AI, while signed prescriptions stay valid."""
    patient = get_patient_or_404(db, patient_id)
    patient.archived_at = datetime.now(timezone.utc)
    db.add(AuditLog(event="patient_archived", patient_id=patient.id,
                    detail={"doctor": doctor.id, "data": patient_dict(patient)}))
    db.commit()
    return {"ok": True}


def _record_assignment(db: Session, patient: Patient, doctor: Doctor, added: list[int], removed: list[int]) -> dict:
    if added or removed:
        db.add(AuditLog(event="patient_assigned", patient_id=patient.id,
                        detail={"by": doctor.id, "added": added, "removed": removed}))
    db.commit()
    return patient_out(patient, assigned_doctors(db, [patient.id]))


@router.put("/{patient_id}/doctors")
def set_patient_doctors(patient_id: int, body: AssignIn, db: Session = Depends(get_db),
                        doctor: Doctor = Depends(current_admin)):
    """Admin only: set exactly which doctors this patient is assigned to."""
    patient = get_patient_or_404(db, patient_id)
    wanted = set(body.doctor_ids)
    valid = {d.id for d in db.query(Doctor).filter(Doctor.id.in_(wanted), Doctor.email.isnot(None),
                                                    Doctor.archived_at.is_(None))}
    if wanted - valid:
        raise HTTPException(400, "Choose active doctors only")
    current = {r.doctor_id: r for r in db.query(PatientDoctor).filter(PatientDoctor.patient_id == patient.id)}
    removed = sorted(set(current) - wanted)
    for doctor_id in removed:
        db.delete(current[doctor_id])
    added = sorted(wanted - set(current))
    for doctor_id in added:
        assign_doctor(db, patient.id, doctor_id, by=doctor.id)
    return _record_assignment(db, patient, doctor, added, removed)


@router.post("/{patient_id}/doctors/me")
def assign_me(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    """Any doctor can take a patient on. Assigning someone else is admin only (PUT /doctors)."""
    patient = get_patient_or_404(db, patient_id)
    added = [doctor.id] if assign_doctor(db, patient.id, doctor.id, by=doctor.id) else []
    return _record_assignment(db, patient, doctor, added, [])


@router.delete("/{patient_id}/doctors/me")
def unassign_me(patient_id: int, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = get_patient_or_404(db, patient_id)
    row = db.get(PatientDoctor, (patient.id, doctor.id))
    if row:
        db.delete(row)
    return _record_assignment(db, patient, doctor, [], [doctor.id] if row else [])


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
        "assigned": assigned_doctors(db, [patient.id]).get(patient.id, []),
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
