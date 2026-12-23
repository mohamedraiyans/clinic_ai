"""Schema upgrades for databases created by an older version of the app.

`Base.metadata.create_all()` creates missing tables but never alters existing ones, so every
column or index added after the first release is listed here. Each statement must be idempotent
(`IF NOT EXISTS`): the whole list runs on every startup.
"""

from sqlalchemy import text
from sqlalchemy.engine import Engine

MIGRATIONS: tuple[str, ...] = (
    # doctors: Google login
    "ALTER TABLE doctors ADD COLUMN IF NOT EXISTS email VARCHAR(200)",
    "ALTER TABLE doctors ADD COLUMN IF NOT EXISTS google_sub VARCHAR(64)",
    "ALTER TABLE doctors ADD COLUMN IF NOT EXISTS picture VARCHAR(400)",
    "CREATE UNIQUE INDEX IF NOT EXISTS ix_doctors_email ON doctors (email)",
    # doctors: admin role, and archive instead of delete
    "ALTER TABLE doctors ADD COLUMN IF NOT EXISTS role VARCHAR(10) NOT NULL DEFAULT 'doctor'",
    "ALTER TABLE doctors ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ",
    # patients: who created and last edited the record
    "ALTER TABLE patients ADD COLUMN IF NOT EXISTS created_by INTEGER",
    "ALTER TABLE patients ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT now()",
    "ALTER TABLE patients ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ",
    # patients: the responsible doctor. Existing patients go to whoever added them (seed patients stay unassigned)
    "ALTER TABLE patients ADD COLUMN IF NOT EXISTS assigned_to INTEGER",
    "UPDATE patients SET assigned_to = created_by WHERE assigned_to IS NULL AND created_by IS NOT NULL",
    # delete = archive, for patients and formulary medicines
    "ALTER TABLE patients ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ",
    "ALTER TABLE medicines ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ",
)


def run_migrations(engine: Engine) -> None:
    """Apply every migration in one transaction."""
    with engine.begin() as conn:
        for statement in MIGRATIONS:
            conn.execute(text(statement))
