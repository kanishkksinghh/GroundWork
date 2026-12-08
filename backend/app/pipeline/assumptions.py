from typing import Any

from app.llm.client import LLMClient
from app.schemas import Assumption, AssumptionCategory, AssumptionStrength, Cluster, Idea

ASSUMPTION_PROMPT = """You are generating testable assumptions from customer pain points.

RULES:
1. Write assumptions as falsifiable statements ("At least X% of ... will ...").
2. cheapest_test must be doable in under a week with no budget.
3. Do not add facts not in the evidence.
4. Return 6-10 assumptions across categories.

Categories: customer, problem, willingness_to_pay, channel, solution, other.

Return JSON array with: statement, category, evidence_ids (pain point ids), cheapest_test.
"""


async def generate_assumptions(
    client: LLMClient,
    idea: Idea,
    kept_clusters: list[Cluster],
    pain_points_by_id: dict[str, Any],
    run_id: str,
) -> list[Assumption]:
    if not kept_clusters:
        return []
    
    class AssumptionList:
        assumptions: list[dict[str, Any]]
        
        def __init__(self, **data: Any):
            self.assumptions = data.get("assumptions", [])
    
    evidence_text = ""
    all_pain_ids = []
    
    for cluster in kept_clusters:
        evidence_text += f"\nCluster: {cluster.label}\n"
        for pp_id in cluster.pain_point_ids:
            if pp_id in pain_points_by_id:
                pp = pain_points_by_id[pp_id]
                evidence_text += f"- [{pp_id}] {pp.quote}\n"
                all_pain_ids.append(pp_id)
    
    user_prompt = f"Idea: {idea.text}\nTarget: {idea.target_customer}\n\nEvidence:\n{evidence_text}"
    
    try:
        response = await client.complete_json(
            step="assumptions",
            run_id=run_id,
            system=ASSUMPTION_PROMPT,
            user=user_prompt,
            schema=AssumptionList,
            temperature=0.7,
        )
    except Exception:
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
            
            strength, strength_reason = classify_strength(len(valid_evidence_ids), category, pain_points_by_id)
            
            assumptions.append(Assumption(
                id=f"assumption_{idx}",
                statement=data.get("statement", "")[:500],
                category=category,
                evidence_ids=valid_evidence_ids,
                strength=strength,
                strength_reason=strength_reason,
                cheapest_test=data.get("cheapest_test", "")[:300],
            ))
        except Exception:
            continue
    
    return assumptions


def classify_strength(
    evidence_count: int,
    category: AssumptionCategory,
    pain_points_by_id: dict[str, Any],
    min_for_supported: int = 3,
) -> tuple[AssumptionStrength, str]:
    if evidence_count >= min_for_supported:
        return AssumptionStrength.supported, f"{evidence_count} supporting points"
    if evidence_count >= 1:
        return AssumptionStrength.weak, f"Only {evidence_count} supporting point(s)"
    return AssumptionStrength.untested, "No linked evidence"
