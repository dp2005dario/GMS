"""Museo de assets (fase 6, bloques 6.6 y 6.7): tipos nuevos, cadena de entrega, dependencias, conjuntos y objetivos.

- Tipos nuevos además de los modelos: `texture`, `animation`, `audio` y `ui` (pestañas del museo). Formatos de
  origen nuevos: imágenes (png, jpg, webp, ktx2, svg) y audio (wav, ogg, mp3).
- Fase `in_game` («En el juego»): el asset ya va en una build (`in_game_build_id`).
- `asset_versions.origin`: desde dónde se subió («blender», «cli», «web»…). Lo manda el exportador o la CLI.
- `asset_versions.process_options`: cómo generar la versión optimizada (reducir texturas, LOD, comprimir y para qué
  plataformas). Vacío = todo, para las plataformas que no cumplen.
- `asset_reviews.goal`: el cambio pedido como objetivo medible («la hoja +20 %»): parte, medida y cambio. La API
  lo compara con la ficha técnica de la versión nueva («+21 % ✓ cambio cumplido»).
- Cadena de entrega: `asset_pipelines` (las fases del estudio, configurables) y, en cada asset, la fase en la que
  está (`stage`) y quién es responsable de cada fase (`stage_owners`). Al aprobar una fase, pasa a la siguiente y
  se avisa a su responsable.
- `asset_dependencies`: «la espada bloquea la animación de ataque». De ahí sale la prioridad («desbloquea a 3
  personas»).
- `asset_sets` y `asset_set_members`: conjuntos («guerrero + armadura + espada») con su límite de triángulos por
  plataforma; la suma sale de las fichas.
- `assets.arena_at` y `arena_by`: el asset se mandó a la arena de LiveOps (la pantalla 3 lo enseña allí).

Revision ID: 0015
Revises: 0014
"""

from alembic import op

revision = "0015"
down_revision = "0014"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
TENANT_CHECK = f"studio_id = {STUDIO_CTX} AND (SELECT gms_access())"
GAMES_CHECK = " AND ((SELECT gms_games()) IS NULL OR game_id = ANY ((SELECT gms_games())::uuid[]))"
KINDS = "'character','prop','environment','vehicle','weapon','texture','animation','audio','ui'"
OLD_KINDS = "'character','prop','environment','vehicle','weapon'"
FORMATS = "'glb','gltf','fbx','png','jpg','webp','ktx2','svg','wav','ogg','mp3'"
STATUSES = "'wip','review','approved','changes_requested','in_game'"


def upgrade() -> None:
    op.execute("ALTER TABLE assets DROP CONSTRAINT assets_kind_check")
    op.execute(f"ALTER TABLE assets ADD CONSTRAINT assets_kind_check CHECK (kind IN ({KINDS}))")
    op.execute("ALTER TABLE asset_budgets DROP CONSTRAINT asset_budgets_kind_check")
    op.execute(f"ALTER TABLE asset_budgets ADD CONSTRAINT asset_budgets_kind_check CHECK (kind IN ({KINDS}))")
    op.execute("ALTER TABLE assets DROP CONSTRAINT assets_review_status_check")
    op.execute(f"ALTER TABLE assets ADD CONSTRAINT assets_review_status_check CHECK (review_status IN ({STATUSES}))")
    op.execute("ALTER TABLE asset_versions DROP CONSTRAINT asset_versions_source_format_check")
    op.execute(
        "ALTER TABLE asset_versions ADD CONSTRAINT asset_versions_source_format_check "
        f"CHECK (source_format IN ({FORMATS}))"
    )
    op.execute("""
        ALTER TABLE assets
            ADD COLUMN in_game_build_id uuid REFERENCES builds(id) ON DELETE SET NULL,
            ADD COLUMN arena_at timestamptz,
            ADD COLUMN arena_by uuid REFERENCES users(id),
            ADD COLUMN stage smallint NOT NULL DEFAULT 0 CHECK (stage >= 0),
            ADD COLUMN stage_owners jsonb NOT NULL DEFAULT '{}'
    """)
    op.execute("ALTER TABLE asset_versions ADD COLUMN origin varchar(20), ADD COLUMN process_options jsonb")
    op.execute("ALTER TABLE asset_reviews ADD COLUMN goal jsonb")

    op.execute("""
        CREATE TABLE asset_pipelines (
            studio_id uuid PRIMARY KEY REFERENCES studios(id),
            stages jsonb NOT NULL CHECK (jsonb_typeof(stages) = 'array' AND jsonb_array_length(stages) BETWEEN 2 AND 8),
            updated_by uuid REFERENCES users(id),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("""
        CREATE TABLE asset_dependencies (
            studio_id uuid NOT NULL REFERENCES studios(id),
            asset_id uuid NOT NULL REFERENCES assets(id),
            blocks_id uuid NOT NULL REFERENCES assets(id),
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (asset_id, blocks_id),
            CHECK (asset_id <> blocks_id)
        )
    """)
    op.execute("CREATE INDEX asset_dependencies_blocks_idx ON asset_dependencies (blocks_id)")
    op.execute("""
        CREATE TABLE asset_sets (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid REFERENCES games(id),
            name varchar(80) NOT NULL,
            max_triangles jsonb NOT NULL DEFAULT '{}',
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("""
        CREATE TABLE asset_set_members (
            studio_id uuid NOT NULL REFERENCES studios(id),
            set_id uuid NOT NULL REFERENCES asset_sets(id) ON DELETE CASCADE,
            asset_id uuid NOT NULL REFERENCES assets(id),
            PRIMARY KEY (set_id, asset_id)
        )
    """)
    for table, games in (
        ("asset_pipelines", False),
        ("asset_dependencies", False),
        ("asset_sets", True),
        ("asset_set_members", False),
    ):
        check = TENANT_CHECK + (GAMES_CHECK if games else "")
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO gms_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({check}) WITH CHECK ({check})")


def downgrade() -> None:
    op.execute("DROP TABLE asset_set_members, asset_sets, asset_dependencies, asset_pipelines")
    op.execute("ALTER TABLE asset_reviews DROP COLUMN goal")
    op.execute("ALTER TABLE asset_versions DROP COLUMN origin, DROP COLUMN process_options")
    op.execute("""
        ALTER TABLE assets
            DROP COLUMN in_game_build_id, DROP COLUMN arena_at, DROP COLUMN arena_by, DROP COLUMN stage,
            DROP COLUMN stage_owners
    """)
    op.execute("UPDATE assets SET review_status = 'approved' WHERE review_status = 'in_game'")
    op.execute("ALTER TABLE assets DROP CONSTRAINT assets_review_status_check")
    op.execute(
        "ALTER TABLE assets ADD CONSTRAINT assets_review_status_check "
        "CHECK (review_status IN ('wip','review','approved','changes_requested'))"
    )
    op.execute(
        "DELETE FROM asset_variants WHERE version_id IN (SELECT id FROM asset_versions WHERE source_format "
        "NOT IN ('glb','gltf','fbx'))"
    )
    op.execute(f"DELETE FROM asset_reviews WHERE asset_id IN (SELECT id FROM assets WHERE kind NOT IN ({OLD_KINDS}))")
    op.execute(f"DELETE FROM asset_versions WHERE asset_id IN (SELECT id FROM assets WHERE kind NOT IN ({OLD_KINDS}))")
    op.execute(f"DELETE FROM assets WHERE kind NOT IN ({OLD_KINDS})")
    op.execute(f"DELETE FROM asset_budgets WHERE kind NOT IN ({OLD_KINDS})")
    for table, column, values in (
        ("assets", "kind", OLD_KINDS),
        ("asset_budgets", "kind", OLD_KINDS),
        ("asset_versions", "source_format", "'glb','gltf','fbx'"),
    ):
        op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {table}_{column}_check")
        op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {table}_{column}_check CHECK ({column} IN ({values}))")
