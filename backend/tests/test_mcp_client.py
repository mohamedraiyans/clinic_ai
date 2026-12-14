"""The MCP client against a real server process over stdio. The model is a scripted fake."""

import asyncio

from app import ai, mcp_client
from app.db import SessionLocal
from app.models import AuditLog

from test_agent import ScriptedLLM, says, wants

AISHA = 1


def test_agent_loop_runs_its_tools_over_mcp(monkeypatch):
    llm = ScriptedLLM(wants(("c1", "check_medicine_safety", {"medicine_name": "Amoxicillin"})),
                      says("Amoxicillin is blocked: penicillin allergy."))
    fake = type("Client", (), {"chat": type("Chat", (), {"completions": llm})})
    monkeypatch.setattr(ai, "_providers", lambda: [("groq", fake, "fake-model")])

    result = asyncio.run(mcp_client.ask(AISHA, "Can I give amoxicillin?"))

    assert result.steps[0]["result"]["blocked"] is True
    assert result.answer.startswith("Amoxicillin is blocked")
    # the model was offered the tools the server reported, not a hard-coded list
    offered = llm.calls[0]["tools"]
    assert {t["function"]["name"] for t in offered} == {
        "get_patient_summary", "list_recent_visits", "check_medicine_safety", "list_safe_medicines"}
    with SessionLocal() as db:  # the call really went through the server process, which audits it
        events = [r.event for r in db.query(AuditLog).order_by(AuditLog.id)]
    assert events == ["mcp_tool_call", "agent_question"]


def test_tool_can_be_called_without_a_model(capsys):
    assert mcp_client.main(["--patient", "1", "--call", "check_medicine_safety", "medicine_name=Amoxicillin"]) == 0
    assert '"blocked": true' in capsys.readouterr().out
