from abc import ABC, abstractmethod

import httpx

from app.config import settings


class LLMError(Exception):
    pass


class LLMUnavailableError(LLMError):
    pass


class LLMRateLimitError(LLMError):
    def __init__(self, retry_after: int = 60) -> None:
        self.retry_after = retry_after
        super().__init__(f"Rate limited, retry after {retry_after}s")


class LLMValidationError(LLMError):
    pass


class Provider(ABC):
    @abstractmethod
    async def complete(
        self,
        system: str,
        user: str,
        temperature: float,
    ) -> str:
        pass


class OpenRouterProvider(Provider):
    def __init__(self) -> None:
        self.base_url = settings.OPENROUTER_BASE_URL
        self.model = settings.OPENROUTER_MODEL
        self.api_key = settings.OPENROUTER_API_KEY

    async def complete(self, system: str, user: str, temperature: float) -> str:
        if not self.api_key:
            raise LLMUnavailableError("OpenRouter API key not configured")
        
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "temperature": temperature,
        }
        
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(
                f"{self.base_url}/chat/completions",
                headers=headers,
                json=payload,
            )
            
            if response.status_code == 429:
                retry_after = int(response.headers.get("Retry-After", 60))
                raise LLMRateLimitError(retry_after)
            
            if response.status_code != 200:
                raise LLMUnavailableError(f"OpenRouter error: {response.status_code}")
            
            data = response.json()
            content: str = data["choices"][0]["message"]["content"]
            return content


class GeminiProvider(Provider):
    def __init__(self) -> None:
        self.api_key = settings.GEMINI_API_KEY
        self.model = settings.GEMINI_MODEL

    async def complete(self, system: str, user: str, temperature: float) -> str:
        if not self.api_key:
            raise LLMUnavailableError("Gemini API key not configured")
        
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        
        payload = {
            "contents": [{"parts": [{"text": f"{system}\n\n{user}"}]}],
            "generationConfig": {"temperature": temperature},
        }
        
        params = {"key": self.api_key}
        
        async with httpx.AsyncClient(timeout=60.0) as client:
            response = await client.post(url, params=params, json=payload)
            
            if response.status_code == 429:
                raise LLMRateLimitError(60)
            
            if response.status_code != 200:
                raise LLMUnavailableError(f"Gemini error: {response.status_code}")
            
            data = response.json()
            content: str = data["candidates"][0]["content"]["parts"][0]["text"]
            return content


class OllamaProvider(Provider):
    def __init__(self) -> None:
        self.base_url = settings.OLLAMA_BASE_URL
        self.model = settings.OLLAMA_MODEL

    async def complete(self, system: str, user: str, temperature: float) -> str:
        url = f"{self.base_url}/api/generate"
        
        payload = {
            "model": self.model,
            "prompt": f"{system}\n\n{user}",
            "stream": False,
            "options": {"temperature": temperature},
        }
        
        async with httpx.AsyncClient(timeout=120.0) as client:
            response = await client.post(url, json=payload)
            
            if response.status_code != 200:
                raise LLMUnavailableError(f"Ollama error: {response.status_code}")
            
            data = response.json()
            content: str = data["response"]
            return content


PROVIDERS: dict[str, type[Provider]] = {
    "openrouter": OpenRouterProvider,
    "gemini": GeminiProvider,
    "ollama": OllamaProvider,
}
