from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field
from typing import List


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = Field(default="BIM Examiner API", alias="APP_NAME")
    db_url: str = Field(default="sqlite:///./app.db", alias="DB_URL")
    data_dir: str = Field(default="./data", alias="DATA_DIR")
    cors_origins: str = Field(default="http://localhost:5173", alias="CORS_ORIGINS")
    xkt_conversion_timeout_s: int = Field(default=1200, alias="XKT_CONVERSION_TIMEOUT_S")

    def cors_origin_list(self) -> List[str]:
        return [x.strip() for x in self.cors_origins.split(",") if x.strip()]


settings = Settings()
