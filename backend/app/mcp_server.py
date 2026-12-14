"""MCP server for the clinic assistant's read-only tools.

The same four tools the in-app agent uses (app/agent.py ClinicTools), exposed through the Model Context
Protocol so any MCP client (Claude Desktop, MCP Inspector, Cursor, our own client) can call them.

    docker compose exec -T api python -m app.mcp_server --patient 1        # speaks MCP on stdin/stdout

Rules this module keeps (see CLAUDE.md):
  * Read-only. No tool edits a patient, writes a prescription or signs anything.
  * The patient is fixed when the server starts (--patient). No tool takes a patient argument, so a client
    cannot choose or switch patients, and no tool returns a name or ID.
  * Safety verdicts come from app/safety.py through ClinicTools. The server never says "safe".
  * stdio only: no network port is opened, so there is no login to bypass (rule 6 covers /api routes).
    Whoever starts the process has database access already. An HTTP transport would need doctor login first.
  * Every tool call is written to audit_log ("mcp_tool_call") with the tool name and arguments.
  * stdout carries the protocol. Never print() here; diagnostics go to stderr.
"""

import argparse
import sys
import warnings

from mcp.server.fastmcp import FastMCP
from mcp.types import ToolAnnotations

from .agent import TOOLS, ClinicTools
from .db import SessionLocal
from .models import AuditLog, active_patient

# mcp/pydantic-settings noise on stderr; it does not affect the server
warnings.filterwarnings("ignore", message=".*Field 'lifespan'.*")

READ_ONLY = ToolAnnotations(readOnlyHint=True, destructiveHint=False, idempotentHint=True, openWorldHint=False)
SERVER_INSTRUCTIONS = (
    "Read-only lookups about ONE patient already selected by the doctor. Use these tools for facts and for "
    "safety results; never guess. A medicine that is not blocked is 'not blocked by the clinic's rules', "
    "never 'safe'. The doctor decides."
)


def _description(name: str) -> str:
    """One source of truth: reuse the descriptions the in-app agent already gives the model."""
    return next(t["function"]["description"] for t in TOOLS if t["function"]["name"] == name)


def build_server(patient_id: int, session_factory=SessionLocal) -> FastMCP:
    """Create the server for one patient. Raises LookupError if that patient does not exist."""
    with session_factory() as db:
        if active_patient(db, patient_id) is None:
            raise LookupError(f"No patient with id {patient_id}")

    server = FastMCP("clinic-ai", instructions=SERVER_INSTRUCTIONS, log_level="WARNING")

    def call(tool: str, args: dict) -> dict:
        """Run one tool with a fresh session, validated by ClinicTools, and audit it."""
        with session_factory() as db:
            patient = active_patient(db, patient_id)
            if patient is None:  # deleted while the server was running
                return {"error": "The selected patient no longer exists"}
            output = ClinicTools(db, patient).run(tool, args)
            db.add(AuditLog(event="mcp_tool_call", patient_id=patient_id,
                            detail={"tool": tool, "args": {k: str(v)[:100] for k, v in args.items()},
                                    "error": "error" in output}))
            db.commit()
            return output

    @server.tool(name="get_patient_summary", description=_description("get_patient_summary"),
                 annotations=READ_ONLY)
    def get_patient_summary() -> dict:
        return call("get_patient_summary", {})

    @server.tool(name="list_recent_visits", description=_description("list_recent_visits"),
                 annotations=READ_ONLY)
    def list_recent_visits(limit: int = 5) -> dict:
        return call("list_recent_visits", {"limit": limit})

    @server.tool(name="check_medicine_safety", description=_description("check_medicine_safety"),
                 annotations=READ_ONLY)
    def check_medicine_safety(medicine_name: str) -> dict:
        return call("check_medicine_safety", {"medicine_name": medicine_name})

    @server.tool(name="list_safe_medicines", description=_description("list_safe_medicines"),
                 annotations=READ_ONLY)
    def list_safe_medicines() -> dict:
        return call("list_safe_medicines", {})

    return server


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Clinic AI MCP server (read-only, one patient, stdio).")
    parser.add_argument("--patient", type=int, required=True, help="Patient id the tools are scoped to")
    args = parser.parse_args(argv)
    try:
        server = build_server(args.patient)
    except LookupError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 2
    print(f"clinic-ai MCP server ready for patient {args.patient} (stdio)", file=sys.stderr)
    server.run(transport="stdio")
    return 0


if __name__ == "__main__":
    sys.exit(main())
