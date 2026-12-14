"""MCP client: the same agent loop as app/agent.py, but every tool call goes through the MCP server.

It starts `app.mcp_server` as a child process (stdio), asks it which tools it has, and hands that list to
the model. Nothing about the tools is hard-coded on this side.

    docker compose exec api python -m app.mcp_client --patient 1                       # list the tools
    docker compose exec api python -m app.mcp_client --patient 1 --call check_medicine_safety medicine_name=Amoxicillin
    docker compose exec api python -m app.mcp_client --patient 1 "Is Amoxicillin safe?"   # needs an LLM key
"""

import argparse
import json
import os
import sys
from contextlib import asynccontextmanager

import anyio
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from . import agent
from .db import SessionLocal
from .models import Patient, active_patient


@asynccontextmanager
async def connect(patient_id: int):
    """A live MCP session with a server scoped to one patient."""
    # The SDK passes only a few environment variables by default; the server needs DATABASE_URL.
    params = StdioServerParameters(command=sys.executable, args=["-m", "app.mcp_server", "--patient", str(patient_id)],
                                   env=dict(os.environ))
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            yield session


def to_model_tools(mcp_tools) -> list[dict]:
    """MCP tool definitions -> the OpenAI-compatible format the model API expects."""
    return [{"type": "function", "function": {"name": t.name, "description": t.description or "",
                                              "parameters": t.inputSchema}} for t in mcp_tools]


async def call_tool(session: ClientSession, name: str, args: dict) -> dict:
    result = await session.call_tool(name, args)
    text = result.content[0].text if result.content else ""
    if result.isError:
        return {"error": text or "Tool failed"}
    return json.loads(text)


async def ask(patient_id: int, question: str, prefer: str | None = None) -> agent.AgentResult:
    async with connect(patient_id) as session:
        schemas = to_model_tools((await session.list_tools()).tools)

        def run_tool(name, args):  # called from the worker thread below
            if not isinstance(args, dict):
                return {"error": "Tool arguments must be a JSON object"}
            return anyio.from_thread.run(call_tool, session, name, args)

        def run_loop():
            with SessionLocal() as db:
                return agent.ask(db, db.get(Patient, patient_id), question, prefer=prefer,
                                 run_tool=run_tool, tool_schemas=schemas)

        return await anyio.to_thread.run_sync(run_loop)


def _parse_args(pairs: list[str]) -> dict:
    out = {}
    for pair in pairs:
        key, _, value = pair.partition("=")
        out[key] = int(value) if value.isdigit() else value
    return out


async def run(args) -> int:
    if args.question:
        result = await ask(args.patient, args.question, args.provider)
        for i, step in enumerate(result.steps, 1):
            print(f"  step {i}: {step['tool']}({json.dumps(step['args'])}) over MCP")
            print(f"          -> {json.dumps(step['result'])[:150]}")
        print(f"\nAnswer ({result.provider}):\n{result.answer}")
        return 0
    async with connect(args.patient) as session:
        if args.call:
            print(json.dumps(await call_tool(session, args.call[0], _parse_args(args.call[1:])), indent=2))
        else:
            for tool in (await session.list_tools()).tools:
                print(f"{tool.name}: {tool.description}")
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Clinic AI MCP client demo.")
    parser.add_argument("question", nargs="?", help="Ask the model; it uses the tools through MCP.")
    parser.add_argument("--patient", type=int, required=True)
    parser.add_argument("--call", nargs="+", metavar="TOOL [key=value]", help="Call one tool without a model")
    parser.add_argument("--provider", choices=["groq", "azure"], default="groq")
    args = parser.parse_args(argv)
    with SessionLocal() as db:
        if active_patient(db, args.patient) is None:
            print(f"No patient with id {args.patient}.", file=sys.stderr)
            return 2
    return anyio.run(run, args)


if __name__ == "__main__":
    sys.exit(main())
