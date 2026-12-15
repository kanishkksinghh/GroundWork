from typing import Any

from pydantic import BaseModel, Field

from app.llm.client import LLMClient
from app.schemas import Assumption, AssumptionCategory, AssumptionStrength, Cluster, Idea


class AssumptionList(BaseModel):
    assumptions: list[dict[str, Any]] = Field(default_factory=list)

ASSUMPTION_PROMPT = """You are generating testable assumptions from customer pain points.

RULES:
1. Write assumptions as falsifiable statements ("At least X% of ... will ...").
2. cheapest_test must be doable in under a week with no budget.
3. Do not add facts not in the evidence.
4. Return 6-10 assumptions across categories.

Categories: customer, problem, willingness_to_pay, channel, solution, other.

Return JSON object with an "assumptions" array of objects, each with:
statement, category, evidence_ids (pain point ids), cheapest_test.
"""

IDEA_ONLY_ASSUMPTION_PROMPT = """You are evaluating a startup idea directly without
customer evidence groups.

RULES:
1. Write assumptions as falsifiable statements ("At least X% of ... will ...")
   that test whether the idea and target customer are viable.
2. Cover the riskiest parts of the idea (problem, customer, willingness_to_pay, channel, solution).
3. cheapest_test must be doable in under a week with no budget.
4. Set evidence_ids to an empty list [].
5. Return 6-10 assumptions across categories.

Categories: customer, problem, willingness_to_pay, channel, solution, other.

Return JSON object with an "assumptions" array of objects, each with:
statement, category, evidence_ids (empty list), cheapest_test.
"""


async def generate_assumptions(
    client: LLMClient,
    idea: Idea,
    kept_clusters: list[Cluster],
    pain_points_by_id: dict[str, Any],
    run_id: str,
) -> list[Assumption]:
    evidence_text = ""
    all_pain_ids: list[str] = []

    for cluster in kept_clusters:
        evidence_text += f"\nCluster: {cluster.label}\n"
        for pp_id in cluster.pain_point_ids:
            if pp_id in pain_points_by_id:
                pp = pain_points_by_id[pp_id]
                evidence_text += f"- [{pp_id}] {pp.quote}\n"
                all_pain_ids.append(pp_id)

    if kept_clusters:
        system_prompt = ASSUMPTION_PROMPT
        user_prompt = (
            f"Idea: {idea.text}\nTarget: {idea.target_customer}\n\n"
            f"Evidence:\n{evidence_text}"
        )
    else:
        system_prompt = IDEA_ONLY_ASSUMPTION_PROMPT
        context_line = f"\nContext: {idea.context}" if idea.context else ""
        user_prompt = (
            f"Idea: {idea.text}\nTarget: {idea.target_customer}{context_line}\n\n"
            "No pain-point clusters were kept. Evaluate this startup idea directly and "
            "generate testable assumptions."
        )

    try:
        response = await client.complete_json(
            step="assumptions",
            run_id=run_id,
            system=system_prompt,
            user=user_prompt,
            schema=AssumptionList,
            temperature=0.7,
        )
    except Exception as e:
        import logging
        logging.getLogger(__name__).error(f"Assumption generation failed: {e}")
        return []
    
    assumptions = []
    for idx, data in enumerate(response.assumptions):
        try:
            category_str = data.get("category", "other")
            try:
                category = AssumptionCategory(category_str)
            except ValueError:
                category = AssumptionCategory.other
            
            evidence_ids = data.get("evidence_ids", [])
            valid_evidence_ids = [eid for eid in evidence_ids if eid in all_pain_ids]
            
            strength, strength_reason = classify_strength(len(valid_evidence_ids))
            
            assumptions.append(Assumption(
                id=f"assumption_{idx}",
                statement=data.get("statement", "")[:500],
                category=category,
                evidence_ids=valid_evidence_ids,
                strength=strength,
                strength_reason=strength_reason,
                cheapest_test=data.get("cheapest_test", "")[:300],
            ))
        except Exception as e:
            import logging
            logging.getLogger(__name__).warning(f"Invalid assumption data: {e}")
            continue
    
    return assumptions


def classify_strength(
    evidence_count: int,
    min_for_supported: int = 3,
) -> tuple[AssumptionStrength, str]:
    if evidence_count >= min_for_supported:
        return AssumptionStrength.supported, f"{evidence_count} supporting points"
    if evidence_count >= 1:
        return AssumptionStrength.weak, f"Only {evidence_count} supporting point(s)"
    return AssumptionStrength.untested, "No linked evidence"
