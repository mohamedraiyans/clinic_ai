"""Formulary view/add/edit/delete, and patient delete."""

import pytest

from app import mcp_server
from app.agent import ClinicTools
from app.db import SessionLocal
from app.models import AuditLog, Medicine, Patient

from conftest import analyze, med, sign

AISHA = 1  # seeded: allergic to penicillin

NEW = {"name": "Testomycin", "drug_class": "macrolide", "typical_dose": "250 mg daily",
       "allergy_class": "Penicillin", "interacts_with": [" Warfarin ", "warfarin"],
       "pregnancy_safe": False, "min_age": 12}


def listing(client):
    return {m["name"]: m for m in client.get("/api/medicines").json()}


def verdicts(client, patient_id=AISHA):
    return {m["name"]: m for m in client.get(f"/api/patients/{patient_id}/formulary").json()}


def events(name):
    with SessionLocal() as db:
        return db.query(AuditLog).filter(AuditLog.event == name).all()


def test_view_the_formulary(client):
    assert len(listing(client)) == 17
    assert listing(client)["Ibuprofen"]["min_age"] == 6


def test_added_medicine_is_cleaned_and_checked_by_the_rules(client):
    r = client.post("/api/medicines", json=NEW)
    assert r.status_code == 201
    assert r.json()["allergy_class"] == "penicillin" and r.json()["interacts_with"] == ["warfarin"]
    assert verdicts(client)["Testomycin"]["blocked"] is True  # Aisha is allergic to penicillin
    assert events("medicine_added")[0].detail["medicine"] == "Testomycin"


@pytest.mark.parametrize("missing", ["pregnancy_safe", "min_age", "drug_class", "typical_dose"])
def test_safety_fields_have_no_silent_default(client, missing):
    body = {k: v for k, v in NEW.items() if k != missing}
    assert client.post("/api/medicines", json=body).status_code == 422


def test_duplicate_name_is_refused_whatever_the_case(client):
    assert client.post("/api/medicines", json={**NEW, "name": "paracetamol"}).status_code == 409


def test_edit_changes_the_safety_verdict_and_is_audited(client):
    cetirizine = listing(client)["Cetirizine"]
    assert verdicts(client)["Cetirizine"]["blocked"] is False
    r = client.put(f"/api/medicines/{cetirizine['id']}", json={**cetirizine, "min_age": 99})
    assert r.status_code == 200
    assert verdicts(client)["Cetirizine"]["blocked"] is True
    assert events("medicine_updated")[0].detail["changes"] == {"min_age": {"from": 2, "to": 99}}


def test_name_cannot_be_changed(client):
    m = listing(client)["Cetirizine"]
    assert client.put(f"/api/medicines/{m['id']}", json={**m, "name": "Other"}).status_code == 400


def test_deleted_medicine_cannot_be_suggested_checked_or_signed(client, monkeypatch):
    m = listing(client)["Paracetamol"]
    assert sign(client, AISHA).status_code == 200  # signed while it was still listed
    assert client.delete(f"/api/medicines/{m['id']}").status_code == 200

    assert "Paracetamol" not in listing(client) and "Paracetamol" not in verdicts(client)
    assert sign(client, AISHA, items=[med("Paracetamol")]).status_code == 400
    monkeypatch.setattr("app.ai.analyze", lambda *a, **k: {"status": "ready", "medicines": [med("Paracetamol")]})
    assert analyze(client, AISHA).json()["removed"][0]["reason"] == "Not in clinic formulary"
    with SessionLocal() as db:
        tools = ClinicTools(db, db.get(Patient, AISHA))
        assert tools.run("check_medicine_safety", {"medicine_name": "Paracetamol"})["found"] is False

    # the old record is untouched
    visit = client.get(f"/api/patients/{AISHA}/history").json()[0]
    assert visit["items"][0]["name"] == "Paracetamol"
    assert client.get(visit["pdf_url"]).status_code == 200
    assert events("medicine_archived")


def test_adding_a_deleted_name_brings_it_back_with_the_new_values(client):
    old = listing(client)["Cetirizine"]
    client.delete(f"/api/medicines/{old['id']}")
    r = client.post("/api/medicines", json={**NEW, "name": "cetirizine", "allergy_class": ""})
    assert r.status_code == 201 and r.json()["min_age"] == 12
    with SessionLocal() as db:
        assert db.query(Medicine).count() == 17


def test_unknown_medicine(client):
    assert client.delete("/api/medicines/9999").status_code == 404


def test_deleted_patient_is_hidden_but_their_prescriptions_stay_valid(client):
    signed = sign(client, AISHA).json()
    assert client.delete(f"/api/patients/{AISHA}").status_code == 200

    assert AISHA not in [p["id"] for p in client.get("/api/patients").json()]
    for path in ("history", "formulary"):
        assert client.get(f"/api/patients/{AISHA}/{path}").status_code == 404
    assert sign(client, AISHA).status_code == 404
    assert analyze(client, AISHA).status_code == 404
    assert client.delete(f"/api/patients/{AISHA}").status_code == 404
    with pytest.raises(LookupError):
        mcp_server.build_server(AISHA)

    assert client.get(signed["pdf_url"]).status_code == 200
    assert client.get(f"/api/verify/{signed['id']}").json()["valid"] is True
    with SessionLocal() as db:
        assert db.get(Patient, AISHA).archived_at is not None  # kept, not erased
    assert events("patient_archived")[0].patient_id == AISHA
