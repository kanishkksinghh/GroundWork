
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
    )

    APP_ENV: str = "development"
    DATABASE_URL: str = "sqlite:///./groundwork.db"
    USE_FAKE_LLM: bool = False
    
    LLM_PROVIDER_ORDER: str = "openrouter,gemini"
    
    OPENROUTER_API_KEY: str | None = None
    OPENROUTER_MODEL: str = "openrouter/google/gemma-7b-it:free"
    OPENROUTER_BASE_URL: str = "https://openrouter.ai/api/v1"
    
    GEMINI_API_KEY: str | None = None
    GEMINI_MODEL: str = "gemini-pro"
    
    OLLAMA_BASE_URL: str = "http://localhost:11434"
    OLLAMA_MODEL: str = "llama2"
    
    MAX_EVIDENCE_CHARS: int = 100000
    MAX_FILE_MB: int = 10
    IDEA_MAX_CHARS: int = 10000
    SAMPLE_MODE_ENABLED: bool = True
    CACHE_DIR: str = ".cache"
    LOG_LEVEL: str = "INFO"

    def get_provider_order(self) -> list[str]:
        return [p.strip() for p in self.LLM_PROVIDER_ORDER.split(",") if p.strip()]


settings = Settings()
