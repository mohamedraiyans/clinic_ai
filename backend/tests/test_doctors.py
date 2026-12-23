"""Admins and doctors: who may sign in, who may add and remove doctors."""

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import AuditLog, Doctor, Prescription

from conftest import DOCTOR_EMAIL, PROFILE, sign

NURSE = "nurse@test.com"   # not in ALLOWED_DOCTOR_EMAILS: only an admin can let this person in


def login(email):
    c = TestClient(app)
    return c, c.post("/api/auth/dev-login", json={"email": email})


def add(client, email=NURSE, **extra):
    return client.post("/api/doctors", json={"email": email, **extra})


@pytest.fixture
def doctor(client):
    """A signed-in normal doctor, added by the admin `client`, with a complete profile."""
    assert add(client, name="Dr. Nurse").status_code == 200
    c, r = login(NURSE)
    assert r.status_code == 200
    assert c.put("/api/auth/me", json={"name": "Dr. Nurse", "reg_no": "REG-9", "clinic": "Test Clinic"}).status_code == 200
    return c


# ------------------------------------------------------------------ roles

def test_emails_in_the_server_settings_are_admins(client):
    me = client.get("/api/auth/me").json()
    assert me["role"] == "admin" and me["is_admin"] is True


def test_a_doctor_added_by_an_admin_is_a_normal_doctor(doctor):
    me = doctor.get("/api/auth/me").json()
    assert me["role"] == "doctor" and me["is_admin"] is False


def test_an_admin_can_add_another_admin(client):
    assert add(client, role="admin").json()["role"] == "admin"
    c, _ = login(NURSE)
    assert c.get("/api/auth/me").json()["is_admin"] is True


# ------------------------------------------------------------------ only admins manage doctors

def test_a_normal_doctor_cannot_list_add_or_remove_doctors(doctor):
    assert doctor.get("/api/doctors").status_code == 403
    assert add(doctor, "someone@test.com").status_code == 403
    assert doctor.delete("/api/doctors/1").status_code == 403


def test_a_signed_out_visitor_cannot_manage_doctors(anon):
    assert anon.get("/api/doctors").status_code == 401
    assert add(anon).status_code == 401


# ------------------------------------------------------------------ adding

def test_a_stranger_cannot_sign_in_until_an_admin_adds_them(client):
    assert login(NURSE)[1].status_code == 403
    assert add(client).status_code == 200
    assert login(NURSE)[1].status_code == 200


def test_the_new_doctor_still_has_to_complete_their_profile(client):
    add(client)
    c, r = login(NURSE)
    assert r.json()["profile_complete"] is False


def test_email_is_cleaned_and_name_defaults_to_the_start_of_the_email(client):
    row = add(client, "  Nurse.Jo@Test.COM ").json()
    assert row["email"] == "nurse.jo@test.com" and row["name"] == "nurse.jo"


@pytest.mark.parametrize("bad", ["", "nurse", "nurse@", "@test.com", "a b@test.com"])
def test_invalid_email_is_rejected(client, bad):
    assert add(client, bad).status_code == 422


def test_adding_the_same_doctor_twice_is_refused(client):
    add(client)
    assert add(client).status_code == 409


def test_an_admin_from_the_server_settings_cannot_be_added_again(client):
    assert add(client, "other@test.com").status_code == 409


def test_the_list_shows_doctors_with_their_role_and_flags(client):
    add(client)
    login(NURSE)
    rows = {r["email"]: r for r in client.get("/api/doctors").json()}
    assert rows[NURSE]["role"] == "doctor" and rows[NURSE]["permanent"] is False
    assert rows[DOCTOR_EMAIL]["role"] == "admin" and rows[DOCTOR_EMAIL]["permanent"] is True
    assert None not in rows   # the seeded demo doctor has no email and is not a login


# ------------------------------------------------------------------ removing = archiving

def test_a_removed_doctor_can_no_longer_sign_in(client):
    doctor_id = add(client).json()["id"]
    assert client.delete(f"/api/doctors/{doctor_id}").status_code == 200
    assert login(NURSE)[1].status_code == 403


def test_a_removed_doctor_is_signed_out_at_once(client, doctor):
    doctor_id = next(r["id"] for r in client.get("/api/doctors").json() if r["email"] == NURSE)
    client.delete(f"/api/doctors/{doctor_id}")
    assert doctor.get("/api/auth/me").status_code == 401
    assert doctor.get("/api/patients").status_code == 401


def test_removing_keeps_the_record_and_their_signed_prescriptions(client, doctor, pid, db):
    assert sign(doctor, pid["Maya Silva"]).status_code == 200
    doctor_id = next(r["id"] for r in client.get("/api/doctors").json() if r["email"] == NURSE)
    client.delete(f"/api/doctors/{doctor_id}")
    db.expire_all()
    row = db.get(Doctor, doctor_id)
    assert row is not None and row.archived_at is not None
    assert db.query(Prescription).filter(Prescription.doctor_id == doctor_id).count() == 1


def test_adding_a_removed_doctor_again_restores_the_same_record(client, db):
    first = add(client).json()
    client.delete(f"/api/doctors/{first['id']}")
    again = add(client).json()
    assert again["id"] == first["id"] and again["archived"] is False
    assert login(NURSE)[1].status_code == 200
    assert [e.event for e in db.query(AuditLog).order_by(AuditLog.id)
            if e.event.startswith("doctor_")] == ["doctor_added", "doctor_archived", "doctor_restored"]


def test_you_cannot_remove_yourself(client):
    my_id = client.get("/api/auth/me").json()["id"]
    assert client.delete(f"/api/doctors/{my_id}").status_code == 400


def test_an_admin_from_the_server_settings_cannot_be_removed(client):
    login("other@test.com")   # creates their record
    other = next(r for r in client.get("/api/doctors").json() if r["email"] == "other@test.com")
    assert client.delete(f"/api/doctors/{other['id']}").status_code == 400
    assert login("other@test.com")[1].status_code == 200


def test_removing_an_unknown_doctor_is_404(client):
    assert client.delete("/api/doctors/99999").status_code == 404


def test_the_seeded_demo_doctor_without_email_cannot_be_removed(client, db):
    demo = db.query(Doctor).filter(Doctor.email.is_(None)).first()
    assert client.delete(f"/api/doctors/{demo.id}").status_code == 404


# ------------------------------------------------------------------ audit

def test_adding_and_removing_is_recorded_with_who_did_it(client, db):
    row = add(client, role="admin").json()
    client.delete(f"/api/doctors/{row['id']}")
    admin_id = client.get("/api/auth/me").json()["id"]
    events = {e.event: e.detail for e in db.query(AuditLog) if e.event.startswith("doctor_")}
    assert events["doctor_added"] == {"by": admin_id, "doctor": row["id"], "email": NURSE, "role": "admin"}
    assert events["doctor_archived"]["by"] == admin_id and events["doctor_archived"]["email"] == NURSE
