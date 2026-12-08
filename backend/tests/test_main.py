import io
import logging
import sys

from fastapi.testclient import TestClient

from app.main import app


def test_health_returns_ok() -> None:
    client = TestClient(app)
    response = client.get("/api/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert "version" in data


def test_settings_load_with_no_keys() -> None:
    import os
    for key in list(os.environ.keys()):
        if "API_KEY" in key:
            del os.environ[key]
    
    from app.config import Settings
    s = Settings()
    assert s.APP_ENV == "development"
    assert s.OPENROUTER_API_KEY is None
    assert s.GEMINI_API_KEY is None


def test_settings_parse_provider_order() -> None:
    from app.config import Settings
    s = Settings(LLM_PROVIDER_ORDER="openrouter, gemini , ollama")
    order = s.get_provider_order()
    assert order == ["openrouter", "gemini", "ollama"]


def test_logs_do_not_contain_secrets() -> None:
    from app.main import SecretFilter
    
    old_stdout = sys.stdout
    sys.stdout = io.StringIO()
    
    handler = logging.StreamHandler(sys.stdout)
    handler.addFilter(SecretFilter())
    
    test_logger = logging.getLogger("test_secret")
    test_logger.handlers.clear()
    test_logger.addHandler(handler)
    test_logger.setLevel(logging.INFO)
    
    test_logger.info("Testing with key sk-1234567890abcdefghijklmnop")
    
    output = sys.stdout.getvalue()
    sys.stdout = old_stdout
    
    assert "sk-1234567890abcdefghijklmnop" not in output
