from pydantic import Field
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    env: str = Field("dev", alias="GMS_ENV")
    # Propietario de la base: solo para migraciones.
    database_url: str = "postgresql://gms:gms@localhost:5432/gms"
    # Rol limitado de la aplicación: sujeto a Row Level Security y sin permiso para alterar la crónica.
    app_database_url: str = "postgresql://gms_app:gms_app@localhost:5432/gms"
    redis_url: str = "redis://localhost:6379/0"
    # Almacenamiento S3: dirección interna (Docker) y la que ven quienes suben o descargan.
    storage_url: str = "http://localhost:9000"
    storage_public_url: str = "http://localhost:9000"
    storage_access_key: str = "gmsadmin"
    storage_secret_key: str = "gmsadmin"
    storage_bucket: str = "gms"
    upload_url_ttl_s: int = 900
    # Ruta pública de la API detrás de Caddy (para las URL de las fotos de perfil)
    api_public_path: str = "/api"
    # Fotos de perfil: hosts de los que se importa el claim `picture` (Google, GitHub, Discord, GitLab, Gravatar)
    avatar_hosts: tuple[str, ...] = (
        "googleusercontent.com",
        "githubusercontent.com",
        "discordapp.com",
        "gitlab.com",
        "gravatar.com",
    )
    # Publicador de eventos outbox → Redis (se desactiva en los tests)
    events_publisher: bool = True
    # Modo demo «Estudio Cronos (demo)»: acceso sin registro, restablecido cada noche
    demo_enabled: bool = True
    # Jugadores simulados que envían telemetría a los juegos de la demo
    demo_players: bool = True
    # Modelos del museo de la demo (apps/web/public/assets, montado en la API por docker-compose)
    demo_assets_dir: str = "/srv/demo_assets"
    # Controlador de despliegues graduales (avanza o revierte los lanzamientos en curso)
    rollout_controller: bool = True
    rollout_check_seconds: float = 15
    # Transcripción de notas de voz (worker de IA con faster-whisper)
    whisper_model: str = "small"
    whisper_cache: str | None = None
    check_timeout_s: float = 2.0
    # Museo de assets: motor Node (worker-assets) y servicio de embeddings CLIP del worker de IA
    assets_engine_url: str = "http://worker-assets:8082"
    assets_engine_timeout_s: float = 900
    ai_worker_url: str = "http://worker-ai:8083"
    embed_timeout_s: float = 5.0
    clip_cache: str | None = None
    # Similitud (coseno de CLIP) a partir de la cual dos assets se consideran posibles duplicados. Medido en la demo:
    # un duplicado real da 1,0; piezas distintas del mismo pack (muro y muro con arco, dos coches) 0,95-0,97
    duplicate_threshold: float = 0.98

    # Correo (invitaciones). Sin host, no se envía nada y la invitación se comparte con su enlace.
    smtp_host: str | None = Field(None, alias="GMS_SMTP_HOST")
    smtp_port: int = Field(1025, alias="GMS_SMTP_PORT")
    smtp_from: str = Field("no-responder@gms.local", alias="GMS_SMTP_FROM")
    smtp_user: str | None = Field(None, alias="GMS_SMTP_USER")
    smtp_password: str | None = Field(None, alias="GMS_SMTP_PASSWORD")
    smtp_starttls: bool = Field(False, alias="GMS_SMTP_STARTTLS")
    public_url: str = Field("http://localhost:8090", alias="GMS_PUBLIC_URL")
    # Cuota de almacenamiento de cada estudio (plan gratuito)
    studio_quota_gb: float = Field(25, alias="GMS_STUDIO_QUOTA_GB")
    # Conexiones que enseña «Equipo → Conexiones» (vacío: no se comprueba)
    keycloak_health_url: str | None = Field(None, alias="GMS_KEYCLOAK_HEALTH_URL")
    jaeger_health_url: str | None = Field(None, alias="GMS_JAEGER_HEALTH_URL")

    # Keycloak (OpenID Connect)
    # Emisor tal como lo ve el navegador: es el valor "iss" de los tokens.
    oidc_issuer: str = "http://localhost:8090/auth/realms/gms"
    # Claves públicas para verificar firmas; dentro de Docker se piden por la red interna.
    oidc_jwks_url: str = "http://keycloak:8080/auth/realms/gms/protocol/openid-connect/certs"
    oidc_audience: str = "gms-api"
    oidc_client_id: str = "gms-web"


settings = Settings()
