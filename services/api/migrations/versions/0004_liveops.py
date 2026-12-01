"""LiveOps: claves de entorno para los juegos, parámetros configurables y versiones de configuración.

Revision ID: 0004
Revises: 0003
"""

from alembic import op

revision = "0004"
down_revision = "0003"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE api_keys (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            environment_id uuid NOT NULL REFERENCES environments(id),
            label varchar(60) NOT NULL,
            prefix varchar(20) NOT NULL,
            key_hash char(64) NOT NULL UNIQUE,
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            last_used_at timestamptz,
            revoked_at timestamptz
        )
    """)
    op.execute("""
        CREATE TABLE config_parameters (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            key varchar(60) NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]*$'),
            label varchar(80) NOT NULL,
            type varchar(10) NOT NULL CHECK (type IN ('number', 'boolean')),
            unit varchar(20),
            min_value double precision,
            max_value double precision,
            safe_min double precision,
            safe_max double precision,
            default_value jsonb NOT NULL,
            critical boolean NOT NULL DEFAULT false,
            description varchar(300),
            position integer NOT NULL DEFAULT 0,
            UNIQUE (game_id, key)
        )
    """)
    # Nunca se edita una versión: cada cambio crea la siguiente. Así existen el historial y la reversión.
    op.execute("""
        CREATE TABLE config_versions (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            environment_id uuid NOT NULL REFERENCES environments(id),
            number integer NOT NULL,
            values jsonb NOT NULL,
            changes jsonb NOT NULL DEFAULT '{}',
            reason varchar(300),
            status varchar(12) NOT NULL CHECK (status IN ('active', 'pending', 'superseded', 'rejected')),
            needs_approval_because varchar(200),
            created_by uuid REFERENCES users(id),
            reviewed_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            activated_at timestamptz,
            UNIQUE (environment_id, number)
        )
    """)
    # Solo puede haber una configuración activa por entorno; lo garantiza la base, no el código.
    op.execute("CREATE UNIQUE INDEX config_one_active_idx ON config_versions (environment_id) WHERE status = 'active'")
    op.execute("GRANT SELECT, INSERT, UPDATE ON api_keys, config_versions TO gms_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON config_parameters TO gms_app")
    for table in ("api_keys", "config_parameters", "config_versions"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_isolation ON {table}
                USING (studio_id = {STUDIO_CTX})
                WITH CHECK (studio_id = {STUDIO_CTX})
        """)


def downgrade() -> None:
    op.execute("DROP TABLE config_versions, config_parameters, api_keys")
