"""Builds: cada paquete subido por plataforma, con número correlativo por juego y hash SHA-256.

Revision ID: 0002
Revises: 0001
"""

from alembic import op

revision = "0002"
down_revision = "0001"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE builds (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            number integer NOT NULL,
            platform varchar(20) NOT NULL CHECK (platform IN ('steam','playstation','switch','web')),
            version varchar(40),
            commit_sha varchar(40),
            branch varchar(100),
            status varchar(20) NOT NULL CHECK (status IN ('pending_upload','uploaded','failed')),
            object_key varchar(300) NOT NULL,
            size_bytes bigint NOT NULL CHECK (size_bytes > 0),
            sha256 char(64) NOT NULL,
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            uploaded_at timestamptz,
            UNIQUE (game_id, number)
        )
    """)
    op.execute("CREATE INDEX builds_game_created_idx ON builds (game_id, created_at DESC)")
    op.execute("GRANT SELECT, INSERT, UPDATE ON builds TO gms_app")
    op.execute("ALTER TABLE builds ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE builds FORCE ROW LEVEL SECURITY")
    op.execute(f"""
        CREATE POLICY tenant_isolation ON builds
            USING (studio_id = {STUDIO_CTX})
            WITH CHECK (studio_id = {STUDIO_CTX})
    """)


def downgrade() -> None:
    op.execute("DROP TABLE builds")
