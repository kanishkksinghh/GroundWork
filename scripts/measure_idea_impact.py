import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app.llm.client import FakeLLM, LLMClient, set_client  # noqa: E402
from app.main import app  # noqa: E402


class RecordingFakeLLM(FakeLLM):
    def __init__(self) -> None:
        super().__init__()
        self.prompt_chars: list[int] = []

    async def complete(self, system: str, user: str, temperature: float) -> str:
        self.prompt_chars.append(len(system) + 1 + len(user))
        return await super().complete(system, user, temperature)


def run_scenario(idea: str) -> dict[str, object]:
    fake = RecordingFakeLLM()
    client_llm = LLMClient(test_mode=True)
    client_llm.set_fake_llm(fake)
    set_client(client_llm)
    client = TestClient(app)

    run_id = client.post(
        "/api/runs",
        data={
            "text": idea,
            "target_customer": "Startup engineering managers",
            "mode": "sample",
        },
    ).json()["id"]
    mine = client.post(f"/api/runs/{run_id}/mine")
    assert mine.status_code == 200
    clusters = client.get(f"/api/runs/{run_id}/clusters").json()
    for cluster in clusters:
        response = client.post(
            f"/api/runs/{run_id}/clusters/{cluster['id']}/decision",
            data={"action": "keep"},
        )
        assert response.status_code == 200
    assumptions_response = client.post(f"/api/runs/{run_id}/generate-assumptions")
    assert assumptions_response.status_code == 200
    assumptions = client.get(f"/api/runs/{run_id}/assumptions").json()
    for assumption in assumptions:
        response = client.post(
            f"/api/runs/{run_id}/assumptions/{assumption['id']}/decision",
            data={"action": "accept", "reason": "Evidence supports this"},
        )
        assert response.status_code == 200
    brief = client.post(f"/api/runs/{run_id}/brief")
    assert brief.status_code == 200

    total_chars = sum(fake.prompt_chars)
    return {
        "idea_chars": len(idea),
        "llm_calls": len(fake.prompt_chars),
        "prompt_chars": total_chars,
        "prompt_tokens_est_chars_div_4": total_chars // 4,
        "per_call_prompt_chars": fake.prompt_chars,
    }


def main() -> None:
    baseline = run_scenario("A" * 120)
    long_idea = run_scenario("A" * 10000)
    delta_chars = int(long_idea["prompt_chars"]) - int(baseline["prompt_chars"])
    delta_tokens = int(long_idea["prompt_tokens_est_chars_div_4"]) - int(
        baseline["prompt_tokens_est_chars_div_4"]
    )
    report = {
        "baseline_120_char_idea": baseline,
        "max_10000_char_idea": long_idea,
        "added_prompt_chars": delta_chars,
        "added_prompt_tokens_est": delta_tokens,
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
