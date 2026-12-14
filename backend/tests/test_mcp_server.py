"""The MCP server (app/mcp_server.py), tested through a real MCP client session held in memory."""

import asyncio
import json

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from app import mcp_server
from app.db import SessionLocal
from app.models import AuditLog, Patient, Prescription

AISHA, JOHN = 1, 2  # seeded: Aisha is allergic to penicillin, John takes warfarin
TOOL_NAMES = {"get_patient_summary", "list_recent_visits", "check_medicine_safety", "list_safe_medicines"}


def with_client(patient_id, work):
    """Start the server for one patient, connect a client, run `await work(session)`, return its result."""
    server = mcp_server.build_server(patient_id)

    async def go():
        async with create_connected_server_and_client_session(server._mcp_server) as session:
            return await work(session)

    return asyncio.run(go())


def payload(result) -> dict:
    return json.loads(result.content[0].text)


def call(patient_id, tool, args=None):
    async def work(session):
        return await session.call_tool(tool, args or {})
    return with_client(patient_id, work)


def test_lists_exactly_the_four_read_only_tools():
    tools = with_client(AISHA, lambda s: s.list_tools()).tools
    assert {t.name for t in tools} == TOOL_NAMES
    for t in tools:
        assert t.annotations.readOnlyHint is True
        assert t.annotations.destructiveHint is False


def test_no_tool_lets_the_client_choose_a_patient():
    tools = with_client(AISHA, lambda s: s.list_tools()).tools
    for t in tools:
        props = set(t.inputSchema.get("properties", {}))
        assert not props & {"patient", "patient_id", "id", "name"}, f"{t.name} takes {props}"


def test_summary_has_no_name_or_id():
    out = payload(call(AISHA, "get_patient_summary"))
    assert out["allergies"] == ["penicillin"]
    assert "Aisha" not in json.dumps(out)
    assert not {"id", "name", "patient_id"} & set(out)


def test_server_is_scoped_to_the_patient_it_was_started_for():
    assert payload(call(JOHN, "get_patient_summary"))["current_medicines"] == ["warfarin", "metformin"]
    assert payload(call(AISHA, "get_patient_summary"))["current_medicines"] == ["Amlodipine"]


def test_allergy_is_blocked_by_the_rules_not_the_client():
    blocked = payload(call(AISHA, "check_medicine_safety", {"medicine_name": "amoxicillin"}))
    assert blocked["found"] and blocked["blocked"] is True
    ok = payload(call(AISHA, "check_medicine_safety", {"medicine_name": "Paracetamol"}))
    assert ok["blocked"] is False
    assert "safe" not in ok  # the server reports "blocked", never a "safe" verdict


def test_interaction_is_a_warning_not_a_block():
    out = payload(call(JOHN, "check_medicine_safety", {"medicine_name": "Ibuprofen"}))
    assert any("warfarin" in w["message"].lower() for w in out["warnings"])


def test_unknown_medicine_is_reported_not_invented():
    out = payload(call(AISHA, "check_medicine_safety", {"medicine_name": "Unobtainium"}))
    assert out == {"found": False, "message": "Not in the clinic formulary"}


def test_safe_medicines_list_leaves_out_blocked_ones():
    names = {m["name"] for m in payload(call(AISHA, "list_safe_medicines"))["medicines"]}
    assert "Amoxicillin" not in names and "Paracetamol" in names


def test_bad_arguments_never_crash_the_server():
    result = call(AISHA, "check_medicine_safety", {"medicine_name": "x" * 500})
    assert payload(result) == {"error": "medicine_name is too long"}
    result = call(AISHA, "list_recent_visits", {"limit": "many"})  # wrong type: rejected by the schema
    assert result.isError


def test_limit_is_clamped():
    out = payload(call(AISHA, "list_recent_visits", {"limit": 9999}))
    assert out == {"visits": []}


def test_every_call_is_audited():
    call(AISHA, "check_medicine_safety", {"medicine_name": "Amoxicillin"})
    call(AISHA, "get_patient_summary")
    with SessionLocal() as db:
        rows = db.query(AuditLog).filter(AuditLog.event == "mcp_tool_call").order_by(AuditLog.id).all()
    assert [r.detail["tool"] for r in rows] == ["check_medicine_safety", "get_patient_summary"]
    assert rows[0].patient_id == AISHA and rows[0].detail["args"] == {"medicine_name": "Amoxicillin"}


def test_nothing_is_ever_written_except_the_audit_log():
    with SessionLocal() as db:
        before = (db.query(Patient).count(), db.query(Prescription).count(),
                  [(p.id, p.allergies, p.current_meds) for p in db.query(Patient).order_by(Patient.id)])
    for tool, args in [("get_patient_summary", {}), ("list_recent_visits", {}),
                       ("check_medicine_safety", {"medicine_name": "Ibuprofen"}), ("list_safe_medicines", {})]:
        call(JOHN, tool, args)
    with SessionLocal() as db:
        after = (db.query(Patient).count(), db.query(Prescription).count(),
                 [(p.id, p.allergies, p.current_meds) for p in db.query(Patient).order_by(Patient.id)])
    assert before == after


def test_unknown_patient_is_refused_at_startup(capsys):
    with pytest.raises(LookupError):
        mcp_server.build_server(9999)
    assert mcp_server.main(["--patient", "9999"]) == 2
    assert "No patient with id 9999" in capsys.readouterr().err
