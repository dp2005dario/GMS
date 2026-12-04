"""Traza de origen en la outbox: el publicador continúa la traza de la petición que creó el evento.

Guarda la cabecera W3C `traceparent` (55 caracteres: versión, traza, tramo y opciones). Vacía si
la petición no se estaba trazando.

Revision ID: 0009
Revises: 0008
"""

from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade() -> None:
    op.execute("ALTER TABLE outbox ADD COLUMN traceparent varchar(55)")


def downgrade() -> None:
    op.execute("ALTER TABLE outbox DROP COLUMN traceparent")
