"""The doctor can add a formulary medicine the AI did not suggest. The same safety rules apply."""

from app.db import SessionLocal
from app.models import Prescription

from conftest import med, sign

AISHA, JOHN = 1, 2  # seeded: Aisha is allergic to penicillin, John takes warfarin


def formulary(client, patient_id):
    r = client.get(f"/api/patients/{patient_id}/formulary")
    assert r.status_code == 200
    return {m["name"]: m for m in r.json()}


def test_needs_login(anon):
    assert anon.get(f"/api/patients/{AISHA}/formulary").status_code == 401


def test_lists_every_medicine_with_this_patients_verdict(client):
    items = formulary(client, AISHA)
    assert len(items) == 17
    assert items["Amoxicillin"]["blocked"] is True
    assert "penicillin" in items["Amoxicillin"]["warnings"][0]["message"]
    assert items["Paracetamol"]["blocked"] is False


def test_interaction_is_shown_as_a_warning_not_a_block(client):
    ibuprofen = formulary(client, JOHN)["Ibuprofen"]
    assert ibuprofen["blocked"] is False
    assert any("warfarin" in w["message"] for w in ibuprofen["warnings"])


def test_unknown_patient(client):
    assert client.get("/api/patients/9999/formulary").status_code == 404


def test_doctor_can_sign_a_medicine_they_added(client):
    assert sign(client, AISHA, items=[med("Cetirizine", "10 mg", "once daily", "5 days")]).status_code == 200


def test_added_medicine_is_still_checked_at_signing(client):
    r = sign(client, AISHA, items=[med("Amoxicillin")])
    assert r.status_code == 400 and "safety" in r.json()["detail"]


def test_cannot_sign_with_a_blank_dose_frequency_or_duration(client):
    for blank in ("dose", "frequency", "duration"):
        r = sign(client, AISHA, items=[{**med("Paracetamol"), blank: "  "}])
        assert r.status_code == 400, blank
        assert "needs a dose" in r.json()["detail"]
    with SessionLocal() as db:
        assert db.query(Prescription).count() == 0
