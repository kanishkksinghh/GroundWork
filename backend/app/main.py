import json
import logging
import sys
from typing import Any

from fastapi import FastAPI

from app.config import settings


class SecretFilter(logging.Filter):
    SECRET_PATTERNS = [
        "sk-",
        "api_key",
        "apikey",
        "token",
        "secret",
        "password",
        "Bearer ",
    ]

    def filter(self, record: logging.LogRecord) -> bool:
        msg = record.getMessage()
        return all(pattern.lower() not in msg.lower() for pattern in self.SECRET_PATTERNS)


class JSONFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        log_obj: dict[str, Any] = {
            "timestamp": self.formatTime(record),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            log_obj["exception"] = self.formatException(record.exc_info)
        return json.dumps(log_obj)


def setup_logging() -> None:
    level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JSONFormatter())
    handler.addFilter(SecretFilter())
    
    root_logger = logging.getLogger()
    root_logger.handlers.clear()
    root_logger.addHandler(handler)
    root_logger.setLevel(level)
    
    logging.getLogger("uvicorn.access").setLevel(logging.WARNING)


setup_logging()

logger = logging.getLogger(__name__)

app = FastAPI(
    title="Groundwork",
    description="AI agent for early-stage founder validation",
    version="0.1.0",
)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "version": app.version}
