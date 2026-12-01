"""Núcleo: estudios, usuarios, miembros, juegos, entornos, plataformas y crónica.

Revision ID: 0001
Revises:
"""

import os

from alembic import op

revision = "0001"
down_revision = None

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
USER_CTX = "nullif(current_setting('app.user_id', true), '')::uuid"
TENANT_TABLES = ("games", "game_platforms", "environments", "audit_log")


def execute_all(block: str) -> None:
    """asyncpg ejecuta una sentencia por llamada: partimos el bloque por ';'."""
    for statement in block.split(";"):
        if statement.strip():
            op.execute(statement)


def upgrade() -> None:
    password = os.environ["GMS_APP_DB_PASSWORD"].replace("'", "''")
    op.execute(f"""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gms_app') THEN
                CREATE ROLE gms_app LOGIN PASSWORD '{password}';
            ELSE
                ALTER ROLE gms_app LOGIN PASSWORD '{password}';
            END IF;
        END $$;
    """)
    op.execute("GRANT USAGE ON SCHEMA public TO gms_app")

    execute_all("""
        CREATE TABLE studios (
            id uuid PRIMARY KEY,
            name varchar(80) NOT NULL,
            slug varchar(40) NOT NULL UNIQUE,
            created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE users (
            id uuid PRIMARY KEY,
            email varchar(254) NOT NULL UNIQUE,
            display_name varchar(80) NOT NULL,
            external_id varchar(255) UNIQUE,
            created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE memberships (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            user_id uuid NOT NULL REFERENCES users(id),
            role varchar(20) NOT NULL
                CHECK (role IN ('owner','admin','developer','qa','artist','viewer')),
            expires_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (studio_id, user_id)
        );
        CREATE INDEX memberships_user_idx ON memberships (user_id);
        CREATE TABLE games (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            name varchar(80) NOT NULL,
            slug varchar(40) NOT NULL,
            engine varchar(20),
            repo_url varchar(300),
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (studio_id, slug)
        );
        CREATE TABLE game_platforms (
            game_id uuid NOT NULL REFERENCES games(id),
            platform varchar(20) NOT NULL CHECK (platform IN ('steam','playstation','switch','web')),
            studio_id uuid NOT NULL REFERENCES studios(id),
            PRIMARY KEY (game_id, platform)
        );
        CREATE TABLE environments (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            name varchar(10) NOT NULL CHECK (name IN ('dev','qa','prod')),
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (game_id, name)
        );
        CREATE TABLE audit_log (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            seq bigint NOT NULL,
            actor_id uuid REFERENCES users(id),
            action varchar(60) NOT NULL,
            resource_type varchar(40) NOT NULL,
            resource_id uuid,
            data jsonb NOT NULL DEFAULT '{}',
            created_at timestamptz NOT NULL,
            prev_hash char(64) NOT NULL,
            hash char(64) NOT NULL,
            UNIQUE (studio_id, seq)
        );
    """)

    # Permisos del rol de la aplicación. La crónica es solo de inserción: sin UPDATE ni DELETE.
    execute_all("""
        GRANT SELECT, INSERT, UPDATE ON studios, users, memberships, games, environments TO gms_app;
        GRANT DELETE ON memberships, game_platforms TO gms_app;
        GRANT SELECT, INSERT ON game_platforms TO gms_app;
        GRANT SELECT, INSERT ON audit_log TO gms_app;
    """)

    # Row Level Security: aunque el código olvide un filtro, PostgreSQL no devuelve datos de otro estudio.
    for table in ("studios", "memberships", *TENANT_TABLES):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")

    execute_all(f"""
        CREATE POLICY studio_access ON studios
            USING (id = {STUDIO_CTX} OR EXISTS (
                SELECT 1 FROM memberships m WHERE m.studio_id = studios.id AND m.user_id = {USER_CTX}))
            WITH CHECK (id = {STUDIO_CTX});
        CREATE POLICY membership_access ON memberships
            USING (studio_id = {STUDIO_CTX} OR user_id = {USER_CTX})
            WITH CHECK (studio_id = {STUDIO_CTX});
    """)
    for table in TENANT_TABLES:
        op.execute(f"""
            CREATE POLICY tenant_isolation ON {table}
                USING (studio_id = {STUDIO_CTX})
                WITH CHECK (studio_id = {STUDIO_CTX})
        """)


def downgrade() -> None:
    op.execute("""
        DROP TABLE audit_log, environments, game_platforms, games, memberships, users, studios;
    """)
