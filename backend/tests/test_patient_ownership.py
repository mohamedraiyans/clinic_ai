"""Whose patient is this: assignment, who may hand a patient over, and the care history."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.main import app
from app.migrations import run_migrations
from app.db import engine
from app.models import AuditLog, Patient

from conftest import analyze, sign

PATIENT = {"name": "New Patient", "age": 40, "sex": "male", "weight_kg": 70}


def doctor_client(admin, email, name):
    """A signed-in normal doctor, added by `admin`."""
    assert admin.post("/api/doctors", json={"email": email, "name": name}).status_code == 200
    c = TestClient(app)
    assert c.post("/api/auth/dev-login", json={"email": email}).status_code == 200
    assert c.put("/api/auth/me", json={"name": name, "reg_no": "REG-1", "clinic": "Test Clinic"}).status_code == 200
    return c


@pytest.fixture
def anna(client):
    return doctor_client(client, "anna@test.com", "Dr. Anna")


@pytest.fixture
def ben(client):
    return doctor_client(client, "ben@test.com", "Dr. Ben")


def me_id(c):
    return c.get("/api/auth/me").json()["id"]


def make_patient(c):
    r = c.post("/api/patients", json=PATIENT)
    assert r.status_code == 201
    return r.json()


def assign(c, patient_id, doctor_id):
    return c.put(f"/api/patients/{patient_id}/assignment", json={"doctor_id": doctor_id})


# ------------------------------------------------------------------ owner on creation

def test_a_new_patient_belongs_to_the_doctor_who_added_them(anna):
    p = make_patient(anna)
    assert p["assigned_to"] == me_id(anna) and p["assigned_to_name"] == "Dr. Anna"


def test_the_patient_list_shows_the_owner(anna, ben):
    make_patient(anna)
    rows = {p["name"]: p for p in ben.get("/api/patients").json()}
    assert rows["New Patient"]["assigned_to_name"] == "Dr. Anna"


def test_the_seeded_patients_start_unassigned(client):
    assert all(p["assigned_to"] is None for p in client.get("/api/patients").json())


def test_editing_a_patient_keeps_the_owner(anna):
    p = make_patient(anna)
    r = anna.put(f"/api/patients/{p['id']}", json={**PATIENT, "age": 41})
    assert r.json()["assigned_to_name"] == "Dr. Anna"


def test_every_doctor_can_still_open_a_patient_who_belongs_to_someone_else(anna, ben):
    p = make_patient(anna)
    assert ben.get(f"/api/patients/{p['id']}/history").status_code == 200
    assert ben.get(f"/api/patients/{p['id']}/formulary").status_code == 200


# ------------------------------------------------------------------ who may hand a patient over

def test_the_owner_can_hand_a_patient_to_a_colleague(anna, ben):
    p = make_patient(anna)
    r = assign(anna, p["id"], me_id(ben))
    assert r.status_code == 200 and r.json()["assigned_to_name"] == "Dr. Ben"


def test_another_doctor_cannot_take_over_someone_elses_patient(anna, ben):
    p = make_patient(anna)
    assert assign(ben, p["id"], me_id(ben)).status_code == 403
    assert ben.get("/api/patients").json()  # still readable, just not reassignable
    owner = next(x for x in anna.get("/api/patients").json() if x["id"] == p["id"])["assigned_to"]
    assert owner == me_id(anna)


def test_an_admin_can_reassign_any_patient(client, anna, ben):
    p = make_patient(anna)
    assert assign(client, p["id"], me_id(ben)).status_code == 200


def test_anyone_can_assign_a_patient_nobody_owns(ben, pid):
    assert assign(ben, pid["Maya Silva"], me_id(ben)).status_code == 200


def test_when_the_owner_has_been_removed_anyone_can_take_the_patient(client, anna, ben):
    p = make_patient(anna)
    client.delete(f"/api/doctors/{me_id(anna)}")
    assert assign(ben, p["id"], me_id(ben)).status_code == 200


def test_you_cannot_assign_to_a_removed_or_unknown_doctor_or_the_demo_doctor(client, anna, ben, db):
    p = make_patient(anna)
    ben_id = me_id(ben)   # read before they are removed: a removed doctor is signed out
    client.delete(f"/api/doctors/{ben_id}")
    assert assign(anna, p["id"], ben_id).status_code == 400
    assert assign(anna, p["id"], 99999).status_code == 400
    demo_id = db.execute(text("select id from doctors where email is null")).scalar()
    assert assign(anna, p["id"], demo_id).status_code == 400


def test_assigning_an_unknown_patient_is_404(anna):
    assert assign(anna, 99999, me_id(anna)).status_code == 404


def test_a_hand_over_is_recorded_with_who_did_it(anna, ben, db):
    p = make_patient(anna)
    assign(anna, p["id"], me_id(ben))
    event = db.query(AuditLog).filter(AuditLog.event == "patient_assigned").one()
    assert event.patient_id == p["id"]
    assert event.detail == {"by": me_id(anna), "from": me_id(anna), "to": me_id(ben)}


# ------------------------------------------------------------------ directory

def test_any_doctor_can_list_active_doctors_without_emails(client, anna, ben):
    client.delete(f"/api/doctors/{me_id(ben)}")
    rows = anna.get("/api/doctors/directory").json()
    names = {r["name"] for r in rows}
    assert "Dr. Anna" in names and "Dr. Ben" not in names and "Dr. Demo Doctor" not in names
    assert all(set(r) == {"id", "name", "clinic"} for r in rows)


# ------------------------------------------------------------------ care history

def test_care_history_shows_owner_treating_doctors_and_who_opened_the_record(client, anna, ben, pid):
    patient_id = pid["Maya Silva"]
    assign(anna, patient_id, me_id(anna))
    assert sign(anna, patient_id).status_code == 200
    assert sign(anna, patient_id).status_code == 200
    assert sign(ben, patient_id).status_code == 200
    anna.get(f"/api/patients/{patient_id}/history")
    ben.get(f"/api/patients/{patient_id}/history")
    ben.get(f"/api/patients/{patient_id}/history")

    team = client.get(f"/api/patients/{patient_id}/care-team").json()
    assert team["assigned"] == {"id": me_id(anna), "name": "Dr. Anna"}
    assert {t["doctor"]: t["visits"] for t in team["treated"]} == {"Dr. Anna": 2, "Dr. Ben": 1}
    assert {v["doctor"]: v["times"] for v in team["viewed"]} == {"Dr. Anna": 1, "Dr. Ben": 2}


def test_care_history_for_a_new_unassigned_patient_is_empty(client, pid):
    team = client.get(f"/api/patients/{pid['Sara Khan']}/care-team").json()
    assert team == {"assigned": None, "treated": [], "viewed": []}


def test_care_history_needs_login_and_an_existing_patient(anon, client):
    assert anon.get("/api/patients/1/care-team").status_code == 401
    assert client.get("/api/patients/99999/care-team").status_code == 404


def test_only_one_patients_views_are_listed(client, anna, pid):
    anna.get(f"/api/patients/{pid['Maya Silva']}/history")
    assert client.get(f"/api/patients/{pid['Sara Khan']}/care-team").json()["viewed"] == []


# ------------------------------------------------------------------ privacy and upgrade

def test_the_owner_is_never_sent_to_the_ai(anna, fake_ai, pid):
    fake_ai.ready()
    assert analyze(anna, pid["Maya Silva"]).status_code == 200
    sent = fake_ai.calls[0]["patient"]
    assert not {"assigned_to", "assigned_to_name", "created_by", "id", "name"} & set(sent)


def test_existing_patients_go_to_whoever_added_them_when_the_database_is_upgraded(client, db):
    db.add(Patient(name="Old Record", age=30, sex="female", weight_kg=60, created_by=7))
    db.add(Patient(name="Seed Like", age=30, sex="female", weight_kg=60))
    db.commit()
    run_migrations(engine)
    run_migrations(engine)   # idempotent
    db.expire_all()
    owners = {p.name: p.assigned_to for p in db.query(Patient)}
    assert owners["Old Record"] == 7 and owners["Seed Like"] is None
