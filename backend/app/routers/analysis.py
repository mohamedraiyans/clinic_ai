"""AI endpoints: differential + medicine draft, and the read-only assistant chat."""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import agent, ai, safety
from ..auth import current_doctor
from ..db import get_db
from ..models import AuditLog, Doctor, Medicine, Patient, active_medicines
from ..schemas import AnalyzeIn, AskIn
from .patients import get_patient_or_404, patient_dict, recent_visits

router = APIRouter(prefix="/api")

MAX_QUESTIONS = 3
PREVIOUS_VISITS_SENT = 5


def _deidentified(patient: Patient) -> dict:
    """What the model may see about the patient: no id, name or contact details."""
    return {k: v for k, v in patient_dict(patient).items() if k not in ("id", "name")}


def _previous_visits(db: Session, patient: Patient) -> list[dict]:
    return [{"date": r.issued_at, "complaint": r.complaint[:300],
             "conditions": [a.get("condition") for a in r.assessments[:2]],
             "medicines": [i["name"] for i in r.items]}
            for r in recent_visits(db, patient.id, PREVIOUS_VISITS_SENT)]


def _screen_medicines(suggested: list[dict], formulary: dict[str, Medicine], patient: Patient):
    """Keep only formulary medicines that pass the safety checks.

    Returns (accepted, removed). Anything the model invented or that is blocked for this
    patient goes to `removed` with the reason, so the doctor can see what was dropped.
    """
    accepted, removed = [], []
    for item in suggested:
        med = formulary.get(str(item.get("name", "")).lower())
        if not med:
            removed.append({"name": item.get("name"), "reason": "Not in clinic formulary"})
            continue
        item["name"] = med.name
        warnings = safety.check(med, patient)
        if safety.is_blocked(warnings):
            removed.append({"name": med.name, "reason": "; ".join(w["message"] for w in warnings)})
            continue
        item["warnings"] = warnings
        accepted.append(item)
    return accepted, removed


@router.post("/analyze")
def analyze(body: AnalyzeIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    patient = get_patient_or_404(db, body.patient_id)
    formulary = {m.name.lower(): m for m in active_medicines(db)}
    formulary_for_model = [{"name": m.name, "class": m.drug_class, "typical_dose": m.typical_dose}
                           for m in formulary.values()]
    try:
        data = ai.analyze(_deidentified(patient), body.complaint, body.qa, formulary_for_model,
                          _previous_visits(db, patient))
    except Exception as e:
        raise HTTPException(502, str(e))

    ready = data.get("status") != "needs_info"
    medicines, removed = (_screen_medicines(data.get("medicines", []), formulary, patient)
                          if ready else ([], []))
    result = {
        "status": "ready" if ready else "needs_info",
        "questions": data.get("questions", [])[:MAX_QUESTIONS],
        "assessments": data.get("assessments", []),
        "red_flags": data.get("red_flags", []),
        "medicines": medicines,
        "removed": removed,
        "provider": data.get("_provider"),
    }
    db.add(AuditLog(event="ai_analyze", patient_id=patient.id,
                    detail={"doctor": doctor.id, "status": result["status"], "provider": result["provider"],
                            "medicines": [m["name"] for m in medicines], "removed": removed}))
    db.commit()
    return result


@router.post("/agent/ask")
def agent_ask(body: AskIn, db: Session = Depends(get_db), doctor: Doctor = Depends(current_doctor)):
    """The doctor asks the read-only assistant a question about the selected patient."""
    patient = get_patient_or_404(db, body.patient_id)
    question = body.question.strip()
    if not question:
        raise HTTPException(422, "Question is empty")
    try:
        result = agent.ask(db, patient, question, history=body.history, doctor_id=doctor.id)
    except RuntimeError as e:
        raise HTTPException(502, str(e))
    return {"answer": result.answer, "steps": result.steps, "provider": result.provider,
            "stopped": result.stopped}
