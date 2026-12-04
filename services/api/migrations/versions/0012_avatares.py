"""Personas: foto de perfil y cuentas borradas.

- `users.avatar_key`: nombre aleatorio de la foto en el almacenamiento (`avatars/<clave>.webp`). Es la URL pública de
  la foto: quien no la conoce no puede adivinarla, y cambiar de foto cambia la clave (caché del navegador sin trucos).
- `users.avatar_source`: de dónde salió la foto. `provider` (la del proveedor de identidad, se importa sola),
  `upload` (subida por la persona: ya no se pisa con la del proveedor), `none` (la quitó: tampoco se reimporta).
- `users.picture_url`: la última URL del claim `picture` que se importó, para descargarla una sola vez.
- `users.deleted_at`: «Borrar mi cuenta» no borra la fila (la crónica encadenada apunta a ella): la deja anónima.

Revision ID: 0012
Revises: 0011
"""

from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade() -> None:
    op.execute(
        """
        ALTER TABLE users
            ADD COLUMN avatar_key varchar(40),
            ADD COLUMN avatar_source varchar(10) CHECK (avatar_source IN ('provider', 'upload', 'none')),
            ADD COLUMN picture_url text,
            ADD COLUMN deleted_at timestamptz
        """
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE users DROP COLUMN avatar_key, DROP COLUMN avatar_source, DROP COLUMN picture_url, "
        "DROP COLUMN deleted_at"
    )
