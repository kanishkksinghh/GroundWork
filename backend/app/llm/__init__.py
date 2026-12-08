from app.llm.client import LLMClient
from app.llm.providers import Provider


def get_provider(client: LLMClient, name: str) -> Provider | None:
    return client.providers.get(name)
