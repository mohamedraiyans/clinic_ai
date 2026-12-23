"""Which doctors a patient is assigned to: a patient can have several, only admins assign other doctors,
and every doctor can take a patient on themselves. Plus the care history."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.db import engine
from app.main import app
from app.migrations import run_migrations
from app.models import AuditLog, Patient, PatientDoctor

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


def names(patient):
    return [d["name"] for d in patient["doctors"]]


def set_doctors(c, patient_id, *doctor_ids):
    return c.put(f"/api/patients/{patient_id}/doctors", json={"doctor_ids": list(doctor_ids)})


def doctors_of(c, patient_id):
    return names(next(p for p in c.get("/api/patients").json() if p["id"] == patient_id))


# ------------------------------------------------------------------ a doctor's own patients

def test_a_new_patient_is_assigned_to_the_doctor_who_added_them(anna):
    assert names(make_patient(anna)) == ["Dr. Anna"]


def test_the_patient_list_shows_the_assigned_doctors(anna, ben):
    p = make_patient(anna)
    assert doctors_of(ben, p["id"]) == ["Dr. Anna"]


def test_the_seeded_patients_start_with_no_doctor(client):
    assert all(p["doctors"] == [] for p in client.get("/api/patients").json())


def test_editing_a_patient_keeps_the_assigned_doctors(anna):
    p = make_patient(anna)
    assert names(anna.put(f"/api/patients/{p['id']}", json={**PATIENT, "age": 41}).json()) == ["Dr. Anna"]


def test_every_doctor_can_still_open_a_patient_assigned_to_someone_else(anna, ben):
    p = make_patient(anna)
    assert ben.get(f"/api/patients/{p['id']}/history").status_code == 200
    assert ben.get(f"/api/patients/{p['id']}/formulary").status_code == 200


# ------------------------------------------------------------------ a patient can have many doctors

def test_a_doctor_can_assign_a_patient_to_themselves_and_the_other_doctor_stays(anna, ben):
    p = make_patient(anna)
    r = ben.post(f"/api/patients/{p['id']}/doctors/me")
    assert r.status_code == 200 and names(r.json()) == ["Dr. Anna", "Dr. Ben"]


def test_assigning_yourself_twice_changes_nothing(anna, ben, db):
    p = make_patient(anna)
    ben.post(f"/api/patients/{p['id']}/doctors/me")
    assert names(ben.post(f"/api/patients/{p['id']}/doctors/me").json()) == ["Dr. Anna", "Dr. Ben"]
    assert db.query(PatientDoctor).filter(PatientDoctor.patient_id == p["id"]).count() == 2


def test_a_doctor_can_take_a_seeded_patient_nobody_has(ben, pid):
    assert names(ben.post(f"/api/patients/{pid['Maya Silva']}/doctors/me").json()) == ["Dr. Ben"]


def test_a_doctor_can_remove_only_themselves_from_a_patient(anna, ben):
    p = make_patient(anna)
    ben.post(f"/api/patients/{p['id']}/doctors/me")
    assert names(ben.delete(f"/api/patients/{p['id']}/doctors/me").json()) == ["Dr. Anna"]
    assert names(ben.delete(f"/api/patients/{p['id']}/doctors/me").json()) == ["Dr. Anna"]   # nothing left to remove


# ------------------------------------------------------------------ only admins assign other doctors

def test_a_normal_doctor_cannot_assign_a_patient_to_another_doctor(anna, ben):
    p = make_patient(anna)
    assert set_doctors(anna, p["id"], me_id(anna), me_id(ben)).status_code == 403
    assert set_doctors(ben, p["id"], me_id(ben)).status_code == 403
    assert doctors_of(anna, p["id"]) == ["Dr. Anna"]


def test_an_admin_can_assign_several_doctors_at_once(client, anna, ben, pid):
    r = set_doctors(client, pid["Maya Silva"], me_id(anna), me_id(ben))
    assert r.status_code == 200 and names(r.json()) == ["Dr. Anna", "Dr. Ben"]


def test_an_admin_sets_the_whole_list_so_doctors_can_be_removed_too(client, anna, ben):
    p = make_patient(anna)
    ben.post(f"/api/patients/{p['id']}/doctors/me")
    assert names(set_doctors(client, p["id"], me_id(ben)).json()) == ["Dr. Ben"]
    assert set_doctors(client, p["id"]).json()["doctors"] == []


def test_the_admin_list_must_contain_active_real_doctors(client, anna, ben, db):
    p = make_patient(anna)
    ben_id = me_id(ben)   # read before removal: a removed doctor is signed out
    client.delete(f"/api/doctors/{ben_id}")
    demo_id = db.execute(text("select id from doctors where email is null")).scalar()
    for bad in (ben_id, 99999, demo_id):
        assert set_doctors(client, p["id"], bad).status_code == 400
    assert doctors_of(client, p["id"]) == ["Dr. Anna"]


def test_assigning_on_an_unknown_patient_is_404(client, anna):
    assert set_doctors(client, 99999, me_id(anna)).status_code == 404
    assert anna.post("/api/patients/99999/doctors/me").status_code == 404


def test_a_removed_doctor_disappears_from_the_patient_and_comes_back_when_restored(client, anna):
    p = make_patient(anna)
    anna_id = me_id(anna)
    client.delete(f"/api/doctors/{anna_id}")
    assert doctors_of(client, p["id"]) == []
    client.post("/api/doctors", json={"email": "anna@test.com"})
    assert doctors_of(client, p["id"]) == ["Dr. Anna"]


def test_assignments_are_recorded_with_who_added_or_removed_whom(client, anna, ben, db):
    p = make_patient(anna)
    ben.post(f"/api/patients/{p['id']}/doctors/me")
    set_doctors(client, p["id"], me_id(anna))
    events = [e.detail for e in db.query(AuditLog).filter(AuditLog.event == "patient_assigned").order_by(AuditLog.id)]
    assert events == [{"by": me_id(ben), "added": [me_id(ben)], "removed": []},
                      {"by": me_id(client), "added": [], "removed": [me_id(ben)]}]


# ------------------------------------------------------------------ directory

def test_any_doctor_can_list_active_doctors_without_emails(client, anna, ben):
    client.delete(f"/api/doctors/{me_id(ben)}")
    rows = anna.get("/api/doctors/directory").json()
    found = {r["name"] for r in rows}
    assert "Dr. Anna" in found and "Dr. Ben" not in found and "Dr. Demo Doctor" not in found
    assert all(set(r) == {"id", "name", "clinic"} for r in rows)


# ------------------------------------------------------------------ care history

def test_care_history_shows_assigned_treating_doctors_and_who_opened_the_record(client, anna, ben, pid):
    patient_id = pid["Maya Silva"]
    set_doctors(client, patient_id, me_id(anna), me_id(ben))
    assert sign(anna, patient_id).status_code == 200
    assert sign(anna, patient_id).status_code == 200
    assert sign(ben, patient_id).status_code == 200
    anna.get(f"/api/patients/{patient_id}/history")
    ben.get(f"/api/patients/{patient_id}/history")
    ben.get(f"/api/patients/{patient_id}/history")

    team = client.get(f"/api/patients/{patient_id}/care-team").json()
    assert [d["name"] for d in team["assigned"]] == ["Dr. Anna", "Dr. Ben"]
    assert {t["doctor"]: t["visits"] for t in team["treated"]} == {"Dr. Anna": 2, "Dr. Ben": 1}
    assert {v["doctor"]: v["times"] for v in team["viewed"]} == {"Dr. Anna": 1, "Dr. Ben": 2}


def test_care_history_for_a_patient_nobody_touched_is_empty(client, pid):
    team = client.get(f"/api/patients/{pid['Sara Khan']}/care-team").json()
    assert team == {"assigned": [], "treated": [], "viewed": []}


def test_care_history_needs_login_and_an_existing_patient(anon, client):
    assert anon.get("/api/patients/1/care-team").status_code == 401
    assert client.get("/api/patients/99999/care-team").status_code == 404


def test_only_one_patients_views_are_listed(client, anna, pid):
    anna.get(f"/api/patients/{pid['Maya Silva']}/history")
    assert client.get(f"/api/patients/{pid['Sara Khan']}/care-team").json()["viewed"] == []


# ------------------------------------------------------------------ privacy and upgrade

def test_the_assigned_doctors_are_never_sent_to_the_ai(anna, fake_ai, pid):
    fake_ai.ready()
    assert analyze(anna, pid["Maya Silva"]).status_code == 200
    sent = fake_ai.calls[0]["patient"]
    assert not {"doctors", "assigned_to", "created_by", "id", "name"} & set(sent)


def test_the_old_single_assigned_doctor_moves_to_the_new_table_once(client, anna):
    # Raw SQL runs on short-lived connections: an open read would block the migrations' ALTER TABLE.
    def sql(statement, **params):
        with engine.begin() as conn:
            result = conn.execute(text(statement), params)
            return result.scalar() if result.returns_rows else None

    run_migrations(engine)   # makes sure the old column exists, as it does on an upgraded database
    aisha = sql("SELECT id FROM patients WHERE name = 'Aisha Rahman'")
    sql("UPDATE patients SET assigned_to = :d WHERE id = :i", d=me_id(anna), i=aisha)
    run_migrations(engine)
    run_migrations(engine)   # idempotent
    assert doctors_of(client, aisha) == ["Dr. Anna"]
    assert sql("SELECT assigned_to FROM patients WHERE id = :i", i=aisha) is None
    # a doctor removed from the patient afterwards must not come back on the next startup
    set_doctors(client, aisha)
    run_migrations(engine)
    assert doctors_of(client, aisha) == []
