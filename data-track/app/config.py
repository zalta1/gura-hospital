from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")

    # SQLite by default (zero setup). For Postgres:
    #   postgresql+psycopg://gura:gura@localhost:5432/gura_data
    database_url: str = f"sqlite:///{(ROOT / 'data' / 'gura_track_b.db').as_posix()}"

    # Shared secret the AI service and front-end send as `X-API-Key`.
    # Empty = auth disabled (local hackathon convenience).
    api_key: str = ""

    # Multiplies every "stuck" threshold. 0.1 makes demos trip flags quickly.
    stuck_scale: float = 1.0

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173"


settings = Settings()
