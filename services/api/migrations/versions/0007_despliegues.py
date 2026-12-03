"""Despliegues: versión estable por entorno y plataforma, lanzamientos graduales (canary) y sus comprobaciones.

Revision ID: 0007
Revises: 0006
"""

from alembic import op

revision = "0007"
down_revision = "0006"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"


def _rls(table: str) -> None:
    op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {table} "
        f"USING (studio_id = {STUDIO_CTX}) WITH CHECK (studio_id = {STUDIO_CTX})"
    )


def upgrade() -> None:
    # Qué build juega cada plataforma en cada entorno cuando no hay un lanzamiento en curso
    op.execute("""
        CREATE TABLE releases (
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            environment_id uuid NOT NULL REFERENCES environments(id),
            platform varchar(20) NOT NULL,
            build_id uuid NOT NULL REFERENCES builds(id),
            updated_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (environment_id, platform)
        )
    """)
    op.execute("""
        CREATE TABLE rollouts (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            environment_id uuid NOT NULL REFERENCES environments(id),
            platform varchar(20) NOT NULL,
            build_id uuid NOT NULL REFERENCES builds(id),
            baseline_build_id uuid REFERENCES builds(id),
            status varchar(12) NOT NULL
                CHECK (status IN ('running', 'paused', 'completed', 'rolled_back', 'cancelled')),
            stages integer[] NOT NULL,
            stage integer NOT NULL DEFAULT 0,
            percent integer NOT NULL,
            bake_seconds integer NOT NULL,
            thresholds jsonb NOT NULL,
            stage_started_at timestamptz NOT NULL DEFAULT now(),
            reason varchar(300),
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            finished_at timestamptz
        )
    """)
    # Como mucho un lanzamiento vivo por entorno y plataforma
    op.execute(
        "CREATE UNIQUE INDEX rollouts_one_live ON rollouts (environment_id, platform) "
        "WHERE status IN ('running', 'paused')"
    )
    op.execute("""
        CREATE TABLE rollout_checks (
            id bigserial PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            rollout_id uuid NOT NULL REFERENCES rollouts(id),
            stage integer NOT NULL,
            percent integer NOT NULL,
            canary jsonb NOT NULL,
            baseline jsonb NOT NULL,
            verdict varchar(12) NOT NULL,
            action varchar(12) NOT NULL,
            reasons jsonb NOT NULL DEFAULT '[]',
            created_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("CREATE INDEX rollout_checks_rollout_idx ON rollout_checks (rollout_id, id)")
    for table in ("releases", "rollouts", "rollout_checks"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE ON {table} TO gms_app")
        _rls(table)
    op.execute("GRANT USAGE ON SEQUENCE rollout_checks_id_seq TO gms_app")


def downgrade() -> None:
    op.execute("DROP TABLE rollout_checks")
    op.execute("DROP TABLE rollouts")
    op.execute("DROP TABLE releases")
