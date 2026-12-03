"""Code Impact Analysis Agent: graph traversal + optional grounded narrative."""
from __future__ import annotations

from ..graph.impact import analyze_impact
from ..llm.base import LLMMessage
from ..llm.factory import get_llm
from ..rag.retriever import build_context, hybrid_search
from .prompts import system_prompt


async def run_impact(repository_id: str, branch: str, nodes: list[dict], edges: list[dict], target: str,
                     change: str = "", max_depth: int = 4) -> dict:
    report = analyze_impact(nodes, edges, target, max_depth)
    llm = get_llm()
    report["narrative"] = None
    report["usage"] = {}
    if llm is None:
        return report
    t = report["target"]
    query = f"{t['label']} {change}"
    items = await hybrid_search(query, repository_id, branch, k=10)
    affected_files = [f["filePath"] for f in report["affectedFiles"][:8]]
    if affected_files:
        items += await hybrid_search(t["label"].split(".")[-1], repository_id, branch, k=6, file_paths=affected_files)
    seen, uniq = set(), []
    for i in items:
        if i.id not in seen:
            seen.add(i.id)
            uniq.append(i)
    context, cites = build_context(uniq, 36_000)
    affected = "\n".join(f"- [{a['confidence']}] d={a['distance']} {a['type']} {a['label']} ({a.get('filePath') or ''}) via {a['via']}"
                         for a in report["affected"][:60])
    prompt = (
        f"Target: {t['type']} {t['label']} ({t.get('filePath') or ''})\nProposed change: {change or 'unspecified modification'}\n"
        f"Structural impact score: {report['score']} ({report['riskLevel']}). Formula: {report['formula']}\n\n"
        f"## Affected entities from graph traversal\n{affected or '(none)'}\n\n## Sources\n{context}\n\n"
        "Write the impact report with sections: 1. Current definition 2. Direct references 3. Affected controllers/services "
        "4. Affected frontend components 5. Affected API consumers 6. Database migration risks 7. Tests to update "
        "8. Suggested implementation 9. Risk assessment. Mark each item Verified or Inferred and cite [S#]."
    )
    text, u = await llm.complete(system_prompt("impact"), [LLMMessage("user", prompt)], max_tokens=6000)
    report["narrative"] = text
    report["citations"] = [c.model_dump() for c in cites]
    report["usage"] = {"inputTokens": u.input_tokens, "outputTokens": u.output_tokens, "provider": llm.name}
    return report
