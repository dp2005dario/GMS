"""Assets: el museo de modelos 3D del estudio, con versiones, variantes por plataforma, revisión y presupuestos.

- `assets`: la pieza (personaje, decorado…), de todo el estudio o de un juego.
- `asset_versions`: cada archivo subido. El original se guarda tal cual; el worker lo normaliza a GLB y saca
  su ficha técnica, su miniatura y sus embeddings (CLIP) para la búsqueda en lenguaje natural.
- `asset_variants`: la versión optimizada para cada plataforma cuyo presupuesto no cumple el original.
- `asset_reviews`: comentarios y decisiones de revisión (un comentario puede ir anclado a un ángulo de cámara
  y un fotograma de la animación, para volver exactamente a lo que se comentó).
- `asset_budgets`: límites por tipo × plataforma que el estudio cambia respecto a los de serie.

Los embeddings usan pgvector (imagen `pgvector/pgvector:pg17`).

Revision ID: 0010
Revises: 0009
"""

import logging
import os
import threading

from alembic import op

revision = "0010"
down_revision = "0009"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
KINDS = "'character','prop','environment','vehicle','weapon'"
PLATFORMS = "'steam','playstation','switch','web'"
TABLES = ("assets", "asset_versions", "asset_variants", "asset_reviews", "asset_budgets")


def execute_all(block: str) -> None:
    for statement in block.split(";"):
        if statement.strip():
            op.execute(statement)


def vector_in_template1() -> None:
    """pgvector también en template1, de la que se copian las bases nuevas.

    El servicio de copias comprueba cada copia restaurándola en una base temporal con el rol `gms_backup`,
    que no es superusuario y no puede crear la extensión: si la base nueva ya la trae, la restauración pasa.
    Va en su propia conexión (y su propio hilo, porque Alembic ya corre dentro de un bucle asyncio).
    """
    import asyncio
    from urllib.parse import urlsplit

    import asyncpg

    url = os.environ.get("DATABASE_URL", "")
    if not url:
        return
    template_url = urlsplit(url)._replace(path="/template1").geturl()

    async def go() -> None:
        conn = await asyncpg.connect(template_url)
        try:
            await conn.execute("CREATE EXTENSION IF NOT EXISTS vector")
        finally:
            await conn.close()

    def run() -> None:
        try:
            asyncio.run(go())
        except Exception as exc:  # noqa: BLE001 - sin esto solo falla la comprobación de copias, que avisa
            logging.getLogger("alembic").warning("No se pudo instalar pgvector en template1: %s", exc)

    thread = threading.Thread(target=run)
    thread.start()
    thread.join()


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    vector_in_template1()
    execute_all(f"""
        CREATE TABLE assets (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            game_id uuid REFERENCES games(id),
            name varchar(80) NOT NULL,
            slug varchar(60) NOT NULL,
            kind varchar(20) NOT NULL CHECK (kind IN ({KINDS})),
            tags text[] NOT NULL DEFAULT '{{}}',
            description varchar(500),
            -- Procedencia y licencia (los assets de terceros deben citar a su autor)
            license varchar(60),
            author varchar(200),
            source_url varchar(300),
            review_status varchar(20) NOT NULL DEFAULT 'wip'
                CHECK (review_status IN ('wip','review','approved','changes_requested')),
            current_version integer NOT NULL DEFAULT 0,
            platform_status jsonb NOT NULL DEFAULT '{{}}',
            created_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            updated_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (studio_id, slug)
        );
        CREATE INDEX assets_studio_updated_idx ON assets (studio_id, updated_at DESC, id);
        CREATE INDEX assets_studio_kind_idx ON assets (studio_id, kind);
        CREATE INDEX assets_studio_review_idx ON assets (studio_id, review_status);
        CREATE INDEX assets_game_idx ON assets (game_id);
        CREATE INDEX assets_tags_idx ON assets USING gin (tags);
        CREATE INDEX assets_platform_status_idx ON assets USING gin (platform_status jsonb_path_ops);

        CREATE TABLE asset_versions (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            asset_id uuid NOT NULL REFERENCES assets(id),
            number integer NOT NULL,
            status varchar(20) NOT NULL
                CHECK (status IN ('pending_upload','pending','ready','failed')),
            source_format varchar(8) NOT NULL CHECK (source_format IN ('glb','gltf','fbx')),
            filename varchar(200) NOT NULL,
            original_key varchar(300) NOT NULL,
            original_bytes bigint NOT NULL CHECK (original_bytes > 0),
            sha256 char(64) NOT NULL,
            note varchar(500),
            glb_key varchar(300),
            glb_bytes bigint,
            thumbnail_key varchar(300),
            stats jsonb,
            validation jsonb,
            checks jsonb NOT NULL DEFAULT '[]',
            diff jsonb NOT NULL DEFAULT '[]',
            -- Posibles duplicados (CLIP). «similar» a secas es palabra reservada en SQL
            similar_assets jsonb NOT NULL DEFAULT '[]',
            image_embedding vector(512),
            text_embedding vector(512),
            error varchar(500),
            attempts integer NOT NULL DEFAULT 0,
            -- El worker «alquila» la versión mientras la procesa: si se cae, el alquiler caduca y otro la retoma
            locked_until timestamptz,
            uploaded_by uuid REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            uploaded_at timestamptz,
            processed_at timestamptz,
            UNIQUE (asset_id, number)
        );
        -- Mismo contenido, mismo archivo: un estudio no guarda dos veces el mismo original.
        -- Las subidas abandonadas (pending_upload) no cuentan.
        CREATE UNIQUE INDEX asset_versions_sha_idx ON asset_versions (studio_id, sha256)
            WHERE status <> 'pending_upload';
        -- La cola del worker: solo las pendientes, por orden de llegada
        CREATE INDEX asset_versions_queue_idx ON asset_versions (uploaded_at) WHERE status = 'pending';
        CREATE INDEX asset_versions_asset_idx ON asset_versions (asset_id, number DESC);
        CREATE INDEX asset_versions_image_idx ON asset_versions USING hnsw (image_embedding vector_cosine_ops);
        CREATE INDEX asset_versions_text_idx ON asset_versions USING hnsw (text_embedding vector_cosine_ops);

        CREATE TABLE asset_variants (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            version_id uuid NOT NULL REFERENCES asset_versions(id),
            platform varchar(20) NOT NULL CHECK (platform IN ({PLATFORMS})),
            glb_key varchar(300) NOT NULL,
            glb_bytes bigint NOT NULL,
            thumbnail_key varchar(300),
            stats jsonb NOT NULL,
            lods jsonb NOT NULL DEFAULT '[]',
            steps jsonb NOT NULL DEFAULT '[]',
            warnings jsonb NOT NULL DEFAULT '[]',
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (version_id, platform)
        );

        CREATE TABLE asset_reviews (
            id uuid PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            asset_id uuid NOT NULL REFERENCES assets(id),
            version_number integer NOT NULL,
            author_id uuid REFERENCES users(id),
            body varchar(2000),
            from_status varchar(20),
            to_status varchar(20),
            -- Cámara (posición y objetivo), fotograma y punto 3D del comentario
            anchor jsonb,
            created_at timestamptz NOT NULL DEFAULT now(),
            CHECK (body IS NOT NULL OR to_status IS NOT NULL)
        );
        CREATE INDEX asset_reviews_asset_idx ON asset_reviews (asset_id, created_at);

        CREATE TABLE asset_budgets (
            studio_id uuid NOT NULL REFERENCES studios(id),
            kind varchar(20) NOT NULL CHECK (kind IN ({KINDS})),
            platform varchar(20) NOT NULL CHECK (platform IN ({PLATFORMS})),
            max_triangles integer NOT NULL CHECK (max_triangles > 0),
            max_vertices integer NOT NULL CHECK (max_vertices > 0),
            max_materials integer NOT NULL CHECK (max_materials > 0),
            max_texture_memory bigint NOT NULL CHECK (max_texture_memory > 0),
            max_texture_size integer NOT NULL CHECK (max_texture_size >= 16),
            max_bones integer NOT NULL CHECK (max_bones >= 0),
            max_file_bytes bigint NOT NULL CHECK (max_file_bytes > 0),
            updated_by uuid REFERENCES users(id),
            updated_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (studio_id, kind, platform)
        );
    """)
    execute_all("""
        GRANT SELECT, INSERT, UPDATE ON assets, asset_versions, asset_variants, asset_reviews TO gms_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON asset_budgets TO gms_app;
        GRANT DELETE ON asset_variants TO gms_app;
    """)
    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"""
            CREATE POLICY tenant_isolation ON {table}
                USING (studio_id = {STUDIO_CTX})
                WITH CHECK (studio_id = {STUDIO_CTX})
        """)


def downgrade() -> None:
    op.execute("DROP TABLE asset_budgets, asset_reviews, asset_variants, asset_versions, assets")
