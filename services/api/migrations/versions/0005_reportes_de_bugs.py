"""QA: reportes de bugs enviados desde el juego, con su repetición exacta y una captura.

Revision ID: 0005
Revises: 0004
"""

from alembic import op

revision = "0005"
down_revision = "0004"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE bug_reports (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid NOT NULL REFERENCES games(id),
            environment_id uuid NOT NULL REFERENCES environments(id),
            number integer NOT NULL,
            title varchar(120) NOT NULL,
            description varchar(2000),
            severity varchar(10) NOT NULL CHECK (severity IN ('low', 'medium', 'high', 'critical')),
            status varchar(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'wont_fix')),
            reporter varchar(60),
            config_version integer,
            game_kind varchar(20),
            frames integer NOT NULL,
            replay_key varchar(300) NOT NULL,
            replay_hash char(16) NOT NULL,
            screenshot_key varchar(300),
            client jsonb NOT NULL DEFAULT '{}',
            created_at timestamptz NOT NULL DEFAULT now(),
            closed_at timestamptz,
            closed_by uuid REFERENCES users(id),
            UNIQUE (game_id, number)
        )
    """)
    op.execute("CREATE INDEX bug_reports_env_time_idx ON bug_reports (environment_id, created_at)")
    op.execute("GRANT SELECT, INSERT, UPDATE ON bug_reports TO gms_app")
    op.execute("ALTER TABLE bug_reports ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE bug_reports FORCE ROW LEVEL SECURITY")
    op.execute(f"""
        CREATE POLICY tenant_isolation ON bug_reports
            USING (studio_id = {STUDIO_CTX})
            WITH CHECK (studio_id = {STUDIO_CTX})
    """)


def downgrade() -> None:
    op.execute("DROP TABLE bug_reports")
