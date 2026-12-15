from datetime import UTC, datetime

from app.llm.client import LLMClient
from app.schemas import Assumption, Brief, Cluster, DecisionLogEntry, Idea, PainPoint


def generate_brief_markdown(
    idea: Idea,
    clusters: list[Cluster],
    assumptions: list[Assumption],
    pain_points: list[PainPoint],
    _decisions: list[DecisionLogEntry],
    dropped_count: int,
    counter_arguments: dict[str, str],
) -> str:
    md = "# Validation Brief\n\n"
    md += f"## Idea\n\n**{idea.text}**\n\n"
    md += f"**Target Customer:** {idea.target_customer}\n\n"
    
    md += "## What the Evidence Says\n\n"
    
    kept_clusters = [c for c in clusters if c.status.value == "kept"]
    if not kept_clusters:
        md += (
            "*No pain-point clusters were kept; assumptions below evaluate the idea directly.*\n\n"
        )
    for cluster in kept_clusters[:3]:
        md += f"### {cluster.label}\n\n"
        md += (
            f"*{cluster.size} pain points, {cluster.source_count} sources, "
            f"avg severity {cluster.avg_severity:.1f}*\n\n"
        )
        
        cluster_points = [p for p in pain_points if p.id in cluster.pain_point_ids]
        for pp in cluster_points[:2]:
            md += f'> "{pp.quote}" (severity {pp.severity})\n\n'
    
    md += "## Assumptions\n\n"
    
    accepted = [a for a in assumptions if a.decision.value == "accepted"]
    edited = [a for a in assumptions if a.decision.value == "edited"]
    rejected = [a for a in assumptions if a.decision.value == "rejected"]
    
    if accepted:
        md += "### Accepted\n\n"
        for a in accepted:
            md += f"- [{a.strength.value}] {a.statement}\n"
            md += f"  - Test: {a.cheapest_test}\n\n"
    
    if edited:
        md += "### Edited\n\n"
        for a in edited:
            if a.edited_statement:
                md += f"- {a.edited_statement}\n\n"
    
    if rejected:
        md += "### Rejected\n\n"
        for a in rejected:
            md += f"- ~~{a.statement}~~ ({a.decision_reason or 'no reason'})\n\n"
    
    if counter_arguments:
        md += "## Strongest Case Against\n\n"
        for _stmt, counter in list(counter_arguments.items())[:1]:
            md += f"{counter}\n\n"
    
    verified = len(pain_points)
    md += (
        f"\n---\n\n**Quote Verification:** "
        f"{verified} of {verified + dropped_count} verified"
    )
    
    return md


async def generate_brief(
    _client: LLMClient,
    run_id: str,
    idea: Idea,
    clusters: list[Cluster],
    assumptions: list[Assumption],
    pain_points: list[PainPoint],
    decisions: list[DecisionLogEntry],
    dropped_count: int,
    counter_arguments: dict[str, str],
) -> Brief:
    markdown = generate_brief_markdown(
        idea, clusters, assumptions, pain_points, decisions, dropped_count, counter_arguments
    )
    
    return Brief(
        run_id=run_id,
        markdown=markdown,
        generated_at=datetime.now(UTC),
    )
