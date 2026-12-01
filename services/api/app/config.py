from pydantic import Field
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    env: str = Field("dev", alias="GMS_ENV")
    # Propietario de la base: solo para migraciones.
    database_url: str = "postgresql://gms:gms@localhost:5432/gms"
    # Rol limitado de la aplicación: sujeto a Row Level Security y sin permiso para alterar la crónica.
    app_database_url: str = "postgresql://gms_app:gms_app@localhost:5432/gms"
    redis_url: str = "redis://localhost:6379/0"
    storage_url: str = "http://localhost:9000"
    check_timeout_s: float = 2.0

    # Keycloak (OpenID Connect)
    # Emisor tal como lo ve el navegador: es el valor "iss" de los tokens.
    oidc_issuer: str = "http://localhost:8090/auth/realms/gms"
    # Claves públicas para verificar firmas; dentro de Docker se piden por la red interna.
    oidc_jwks_url: str = "http://keycloak:8080/auth/realms/gms/protocol/openid-connect/certs"
    oidc_audience: str = "gms-api"
    oidc_client_id: str = "gms-web"


settings = Settings()
