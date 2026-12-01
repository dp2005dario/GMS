from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str = "postgresql://gms:gms@localhost:5432/gms"
    redis_url: str = "redis://localhost:6379/0"
    storage_url: str = "http://localhost:9000"
    check_timeout_s: float = 2.0


settings = Settings()
