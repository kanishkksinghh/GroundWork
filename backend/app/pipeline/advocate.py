from pydantic import BaseModel, Field

from app.llm.client import LLMClient
from app.schemas import Assumption, Idea


class AdvocateResponse(BaseModel):
    counter_arguments: dict[str, str] = Field(default_factory=dict)
    risks: list[str] = Field(default_factory=list)

ADVOCATE_PROMPT = """You are playing devil's advocate for a startup idea.

RULES:
1. Find the strongest counter-argument using ONLY the provided evidence.
2. If evidence has no basis for counter-argument, say
   "no counter-evidence found in the provided data".
3. Never invent counter-claims.
4. Reference specific evidence IDs.
5. List 3 "ways this idea could be wrong".

Return JSON with:
- counter_arguments: dict mapping assumption statement to counter argument text
- risks: list of 3 risk statements
"""


async def devils_advocate(
    client: LLMClient,
    idea: Idea,
    assumptions: list[Assumption],
    evidence_text: str,
    run_id: str,
) -> tuple[dict[str, str], list[str]]:
    if not assumptions:
        return {}, []
    
    assumption_list = "\n".join([f"- [{a.id}] {a.statement}" for a in assumptions])
    
    user_prompt = (
        f"Idea: {idea.text}\n\nAssumptions:\n{assumption_list}\n\n"
        f"Evidence:\n{evidence_text}"
    )
    
    try:
        response = await client.complete_json(
            step="advocate",
            run_id=run_id,
            system=ADVOCATE_PROMPT,
            user=user_prompt,
            schema=AdvocateResponse,
            temperature=0.5,
        )
        
        return response.counter_arguments, response.risks
    except Exception:
        return {}, []
