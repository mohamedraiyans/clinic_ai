"""Who may sign in. Admins add doctors by email and remove (archive) them; doctors cannot."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from ..auth import current_admin, current_doctor, is_env_admin
from ..db import get_db
from ..models import AuditLog, Doctor
from ..schemas import DoctorIn

router = APIRouter(prefix="/api/doctors")


def doctor_row(d: Doctor) -> dict:
    return {"id": d.id, "name": d.name, "email": d.email, "role": d.role, "picture": d.picture,
            "reg_no": d.reg_no, "clinic": d.clinic, "profile_complete": bool(d.reg_no and d.clinic),
            "archived": d.archived_at is not None,
            "permanent": is_env_admin(d.email or "")}   # set in the server settings, cannot be removed here


@router.get("")
def list_doctors(db: Session = Depends(get_db), admin: Doctor = Depends(current_admin)):
    rows = db.query(Doctor).filter(Doctor.email.isnot(None)).order_by(Doctor.name).all()
    return [doctor_row(d) for d in rows]


@router.get("/directory")
def directory(db: Session = Depends(get_db), _: Doctor = Depends(current_doctor)):
    """Active doctors by name, for any doctor to pick from when handing over a patient. No emails."""
    rows = db.query(Doctor).filter(Doctor.email.isnot(None), Doctor.archived_at.is_(None)).order_by(Doctor.name).all()
    return [{"id": d.id, "name": d.name, "clinic": d.clinic} for d in rows]


@router.post("")
def add_doctor(body: DoctorIn, db: Session = Depends(get_db), admin: Doctor = Depends(current_admin)):
    if is_env_admin(body.email):
        raise HTTPException(409, "This email is already an admin (set in the server settings)")
    doctor = db.query(Doctor).filter(Doctor.email == body.email).first()
    if doctor and doctor.archived_at is None:
        raise HTTPException(409, "This email is already a doctor")
    event = "doctor_added"
    if doctor:   # added again after being removed: restore the same record, so their past prescriptions stay linked
        doctor.archived_at, doctor.role = None, body.role
        event = "doctor_restored"
    else:
        doctor = Doctor(name=body.name or body.email.split("@")[0], email=body.email, role=body.role,
                        reg_no="", clinic="")
        db.add(doctor)
    db.flush()
    db.add(AuditLog(event=event, detail={"by": admin.id, "doctor": doctor.id, "email": doctor.email,
                                         "role": doctor.role}))
    db.commit()
    return doctor_row(doctor)


@router.delete("/{doctor_id}")
def remove_doctor(doctor_id: int, db: Session = Depends(get_db), admin: Doctor = Depends(current_admin)):
    doctor = db.get(Doctor, doctor_id)
    if doctor is None or doctor.email is None:
        raise HTTPException(404, "Doctor not found")
    if doctor.id == admin.id:
        raise HTTPException(400, "You cannot remove yourself")
    if is_env_admin(doctor.email):
        raise HTTPException(400, "This admin is set in the server settings and cannot be removed here")
    if doctor.archived_at is None:
        doctor.archived_at = datetime.now(timezone.utc)
        db.add(AuditLog(event="doctor_archived", detail={"by": admin.id, "doctor": doctor.id, "email": doctor.email}))
        db.commit()
    return {"ok": True}
