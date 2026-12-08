from collections import defaultdict
from typing import Any

from app.llm.client import LLMClient
from app.schemas import Cluster, ClusterStatus, PainPoint


def compute_cluster_stats(pain_points: list[PainPoint]) -> tuple[int, float]:
    if not pain_points:
        return 0, 0.0
    
    size = len(pain_points)
    avg_severity = sum(p.severity for p in pain_points) / size
    
    return size, avg_severity


def simple_cluster_by_keywords(pain_points: list[PainPoint]) -> dict[str, list[PainPoint]]:
    keyword_groups: dict[str, list[PainPoint]] = defaultdict(list)
    ungrouped: list[PainPoint] = []
    
    keywords = [
        ("cost", ["cost", "price", "expensive", "cheap", "pay", "money", "afford", "budget"]),
        ("usability", ["difficult", "hard", "complex", "confusing", "simple", "easy", "intuitive"]),
        ("performance", ["slow", "fast", "speed", "lag", "performance", "load", "quick"]),
        ("support", ["support", "help", "service", "responsive", "customer"]),
        ("features", ["feature", "missing", "lack", "need", "want", "wish"]),
    ]
    
    for pp in pain_points:
        text = f"{pp.quote} {pp.paraphrase}".lower()
        matched = False
        
        for group_name, group_keywords in keywords:
            if any(kw in text for kw in group_keywords):
                keyword_groups[group_name].append(pp)
                matched = True
                break
        
        if not matched:
            ungrouped.append(pp)
    
    if ungrouped:
        keyword_groups["ungrouped"] = ungrouped
    
    return dict(keyword_groups)


async def label_clusters(
    client: LLMClient,
    clustersWithData: dict[str, list[PainPoint]],
    run_id: str,
) -> list[Cluster]:
    if not clustersWithData:
        return []
    
    clusters: list[Cluster] = []
    cluster_id = 0
    
    class ClusterLabels:
        labels: dict[str, str]
        
        def __init__(self, **data: Any):
            self.labels = data.get("labels", {})
    
    cluster_descriptions = {}
    for group_name, points in clustersWithData.items():
        if group_name == "ungrouped":
            continue
        sample_quotes = [p.quote for p in points[:3]]
        cluster_descriptions[group_name] = sample_quotes
    
    if cluster_descriptions:
        prompt_data = json.dumps(cluster_descriptions, indent=2)
        try:
            response = await client.complete_json(
                step="cluster_labels",
                run_id=run_id,
                system="You are labeling pain point clusters. Return JSON with 'labels' dict mapping cluster names to short descriptive labels.",
                user=f"Clusters with sample quotes:\n{prompt_data}",
                schema=ClusterLabels,
                temperature=0.3,
            )
            labels = response.labels
        except Exception:
            labels = {k: k.title() for k in cluster_descriptions}
    else:
        labels = {}
    
    for group_name, points in clustersWithData.items():
        if not points:
            continue
        
        source_ids = set(p.source_id for p in points)
        size, avg_severity = compute_cluster_stats(points)
        
        label = labels.get(group_name, group_name.title())
        
        clusters.append(Cluster(
            id=f"cluster_{cluster_id}",
            label=label,
            summary=f"{size} pain points about {label.lower()}",
            pain_point_ids=[p.id for p in points],
            size=size,
            avg_severity=avg_severity,
            source_count=len(source_ids),
            status=ClusterStatus.pending,
        ))
        cluster_id += 1
    
    return clusters


import json


def merge_clusters(clusters: list[Cluster], target_id: str, source_ids: list[str]) -> list[Cluster]:
    target_idx = None
    source_indices = []
    
    for i, c in enumerate(clusters):
        if c.id == target_id:
            target_idx = i
        elif c.id in source_ids:
            source_indices.append(i)
    
    if target_idx is None:
        return clusters
    
    target = clusters[target_idx]
    all_points = list(target.pain_point_ids)
    all_sources = set()
    
    for idx in sorted(source_indices, reverse=True):
        source = clusters[idx]
        all_points.extend(source.pain_point_ids)
        all_sources.add(source.id)
        clusters.pop(idx)
    
    for pp_id in all_points:
        all_sources.add(pp_id.split("_")[0])
    
    target.pain_point_ids = list(set(all_points))
    target.size = len(target.pain_point_ids)
    target.source_count = len(all_sources)
    target.status = ClusterStatus.merged
    
    return clusters
