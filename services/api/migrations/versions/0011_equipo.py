"""Equipo: invitaciones por enlace y pases de freelance, con la caducidad y los juegos comprobados en RLS.

- `memberships.game_ids`: si no es NULL, el miembro solo ve esos juegos (pase de freelance). Junto con
  `memberships.expires_at` (que ya existía), un pase es «estos juegos hasta esta fecha».
- `invitations`: enlace de un solo uso con rol, juegos, fecha de fin del acceso y caducidad del propio enlace.
  Del secreto solo se guarda su sha256: quien lea la base (o una copia) no puede aceptar ninguna invitación.

Hasta ahora las políticas solo comparaban `studio_id` con el estudio que fija la API. Ahora PostgreSQL comprueba
además, una vez por consulta, que quien pide (app.user_id) es miembro con el acceso en vigor (`gms_access()`), y
en las tablas con `game_id`, que el juego está entre los suyos (`gms_games()`). Si el código de la API olvida una
comprobación, un pase caducado o de otro juego sigue sin ver nada. Sin app.user_id (tareas de sistema, claves de
los juegos) las dos funciones no restringen nada: ahí manda la clave o el rol propietario.

Revision ID: 0011
Revises: 0010
"""

from alembic import op

revision = "0011"
down_revision = "0010"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
USER_CTX = "nullif(current_setting('app.user_id', true), '')::uuid"
INVITATION_CTX = "nullif(current_setting('app.invitation', true), '')"

# Tablas de inquilino y qué columna dice de qué juego es cada fila (None: no es de un juego concreto)
TENANT = {
    "games": "id",
    "game_platforms": "game_id",
    "environments": "game_id",
    "builds": "game_id",
    "api_keys": "game_id",
    "config_parameters": "game_id",
    "config_versions": "game_id",
    "bug_reports": "game_id",
    "releases": "game_id",
    "rollouts": "game_id",
    "assets": "game_id",
    # Hijas de una fila con juego: se llega a ellas a través de su padre, que ya está filtrado
    "rollout_checks": None,
    "asset_versions": None,
    "asset_variants": None,
    "asset_reviews": None,
    # Del estudio entero. La crónica la lee quien escribe (para encadenar el hash), así que a los pases
    # se la oculta la API, no la base.
    "asset_budgets": None,
    "audit_log": None,
    "invitations": None,
}


def tenant_policy(table: str, column: str | None) -> str:
    check = f"studio_id = {STUDIO_CTX} AND (SELECT gms_access())"
    if column:
        # (SELECT …) hace que PostgreSQL lo calcule una vez por consulta, no una vez por fila
        check += f" AND ((SELECT gms_games()) IS NULL OR {column} = ANY ((SELECT gms_games())::uuid[]))"
    return check


def upgrade() -> None:
    op.execute("ALTER TABLE memberships ADD COLUMN game_ids uuid[]")
    op.execute("ALTER TABLE memberships ADD COLUMN invited_by uuid REFERENCES users(id)")
    op.execute("ALTER TABLE memberships ADD COLUMN note varchar(120)")
    op.execute("ALTER TABLE memberships ADD CONSTRAINT memberships_games_not_empty CHECK (cardinality(game_ids) > 0)")

    op.execute("""
        CREATE TABLE invitations (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            role varchar(20) NOT NULL CHECK (role IN ('owner','admin','developer','qa','artist','viewer')),
            game_ids uuid[] CHECK (cardinality(game_ids) > 0),
            access_until timestamptz,
            expires_at timestamptz NOT NULL,
            token_hash char(64) NOT NULL UNIQUE,
            note varchar(120),
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            accepted_by uuid REFERENCES users(id),
            accepted_at timestamptz,
            revoked_by uuid REFERENCES users(id),
            revoked_at timestamptz,
            CHECK (access_until IS NULL OR access_until > created_at)
        )
    """)
    op.execute("CREATE INDEX invitations_studio_idx ON invitations (studio_id, created_at DESC)")
    op.execute("GRANT SELECT, INSERT, UPDATE ON invitations TO gms_app")
    op.execute("ALTER TABLE invitations ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE invitations FORCE ROW LEVEL SECURITY")

    # Quien pide ¿es miembro con el acceso en vigor? (Sin usuario en el contexto: tarea de sistema o clave de juego.)
    op.execute(f"""
        CREATE FUNCTION gms_access() RETURNS boolean LANGUAGE sql STABLE AS $$
            SELECT {USER_CTX} IS NULL OR EXISTS (
                SELECT 1 FROM memberships m
                WHERE m.studio_id = {STUDIO_CTX} AND m.user_id = {USER_CTX}
                  AND (m.expires_at IS NULL OR m.expires_at > now()))
        $$
    """)
    # Los juegos a los que se limita quien pide (NULL = todos)
    op.execute(f"""
        CREATE FUNCTION gms_games() RETURNS uuid[] LANGUAGE sql STABLE AS $$
            SELECT m.game_ids FROM memberships m
            WHERE {USER_CTX} IS NOT NULL AND m.studio_id = {STUDIO_CTX} AND m.user_id = {USER_CTX}
        $$
    """)
    op.execute("GRANT EXECUTE ON FUNCTION gms_access(), gms_games() TO gms_app")

    for table, column in TENANT.items():
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        condition = tenant_policy(table, column)
        if table == "invitations":
            # Quien tiene el enlace ve (y acepta) esa invitación, aunque aún no sea miembro
            using = f"({condition}) OR token_hash = {INVITATION_CTX}"
            op.execute(
                f"CREATE POLICY tenant_isolation ON {table} USING ({using}) WITH CHECK (studio_id = {STUDIO_CTX})"
            )
        else:
            op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({condition}) WITH CHECK ({condition})")

    # El estudio deja de aparecer en «mis estudios» cuando el pase caduca
    op.execute("DROP POLICY studio_access ON studios")
    op.execute(f"""
        CREATE POLICY studio_access ON studios
            USING (id = {STUDIO_CTX} OR EXISTS (
                SELECT 1 FROM memberships m WHERE m.studio_id = studios.id AND m.user_id = {USER_CTX}
                  AND (m.expires_at IS NULL OR m.expires_at > now())))
            WITH CHECK (id = {STUDIO_CTX})
    """)


def downgrade() -> None:
    for table in TENANT:
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
    op.execute("DROP TABLE invitations")
    for table in TENANT:
        if table != "invitations":
            op.execute(
                f"CREATE POLICY tenant_isolation ON {table} USING (studio_id = {STUDIO_CTX}) "
                f"WITH CHECK (studio_id = {STUDIO_CTX})"
            )
    op.execute("DROP POLICY studio_access ON studios")
    op.execute(f"""
        CREATE POLICY studio_access ON studios
            USING (id = {STUDIO_CTX} OR EXISTS (
                SELECT 1 FROM memberships m WHERE m.studio_id = studios.id AND m.user_id = {USER_CTX}))
            WITH CHECK (id = {STUDIO_CTX})
    """)
    op.execute("DROP FUNCTION gms_access(), gms_games()")
    op.execute("ALTER TABLE memberships DROP COLUMN game_ids, DROP COLUMN invited_by, DROP COLUMN note")
