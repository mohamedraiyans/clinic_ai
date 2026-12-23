"""Application entry point: startup, API docs settings and router registration."""

import os
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import auth
from .db import Base, SessionLocal, engine
from .migrations import run_migrations
from .routers import analysis, doctors, medicines, patients, prescriptions, verify
from .seed import seed


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    run_migrations(engine)
    with SessionLocal() as db:
        seed(db)
    yield


def docs_settings(env=os.environ) -> dict:
    """On the public server (DISABLE_API_DOCS=1) the interactive API docs are switched off, so the
    list of endpoints is not shown to strangers. Locally and in tests they stay on."""
    if env.get("DISABLE_API_DOCS") == "1":
        return {"docs_url": None, "redoc_url": None, "openapi_url": None}
    return {}


app = FastAPI(title="Clinic AI", lifespan=lifespan, **docs_settings())
for module in (auth, patients, doctors, medicines, analysis, prescriptions, verify):
    app.include_router(module.router)
