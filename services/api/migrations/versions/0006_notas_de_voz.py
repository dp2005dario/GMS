"""QA: nota de voz en los reportes de bugs y su transcripción automática (Whisper).

Revision ID: 0006
Revises: 0005
"""

from alembic import op

revision = "0006"
down_revision = "0005"


def upgrade() -> None:
    op.execute("""
        ALTER TABLE bug_reports
            ADD COLUMN voice_key varchar(300),
            ADD COLUMN voice_seconds real,
            ADD COLUMN transcript varchar(4000),
            ADD COLUMN transcript_lang varchar(8),
            ADD COLUMN transcript_status varchar(10) NOT NULL DEFAULT 'none'
                CHECK (transcript_status IN ('none', 'pending', 'done', 'failed'))
    """)


def downgrade() -> None:
    op.execute("""
        ALTER TABLE bug_reports
            DROP COLUMN voice_key, DROP COLUMN voice_seconds, DROP COLUMN transcript,
            DROP COLUMN transcript_lang, DROP COLUMN transcript_status
    """)
