"""Conversational code assistant orchestrated with LangGraph.

route_intent -> retrieve -> expand_graph -> generate (streams tokens) -> verify_citations
"""
from __future__ import annotations

import re
from typing import Any, AsyncIterator, TypedDict

from langgraph.config import get_stream_writer
from langgraph.graph import END, START, StateGraph

from ..config import get_settings
from ..llm.base import LLMMessage, StreamResult
from ..llm.factory import get_llm
from ..rag.retriever import build_context, hybrid_search, validate_citations
from .graph_context import relationship_facts
from .prompts import system_prompt

INTENT_RULES: list[tuple[str, re.Pattern]] = [
    ("security", re.compile(r"secur|vulnerab|inject|xss|csrf|ssrf|owasp|secret|auth(?:entication|orization)? (?:bypass|flaw)|exploit|sanitiz", re.I)),
    ("impact", re.compile(r"what happens if|impact|if i (?:change|remove|rename|delete)|break(?:ing)?|affected|migrat", re.I)),
    ("performance", re.compile(r"slow|perf|n\+1|optimi[sz]|latency|index(?:es)?\b|memory|bottleneck|re-?render|bundle", re.I)),
    ("bug", re.compile(r"\bbug|error|crash|fail|wrong|race|null|undefined|exception|missing validation|edge case", re.I)),
    ("tests", re.compile(r"\btests?\b|coverage|unit test|spec\b", re.I)),
    ("repository", re.compile(r"architect|structure|overview|flow|how does|how do|explain|where is|lifecycle|module|duplicate|find (?:all|every)", re.I)),
]


def classify_intent(question: str) -> str:
    for intent, rx in INTENT_RULES:
        if rx.search(question):
            return intent
    return "general"


class ChatState(TypedDict, total=False):
    repository_id: str
    branch: str
    question: str
    history: list[dict]
    file_paths: list[str]
    intent: str
    retrieved: list[Any]
    facts: list[str]
    context: str
    citations: list[dict]
    answer: str
    usage: dict
    mode: str
    unverified: list[str]


async def route_intent(state: ChatState) -> ChatState:
    return {"intent": classify_intent(state["question"])}


async def retrieve(state: ChatState) -> ChatState:
    q = state["question"]
    prev_user = [m["content"] for m in state.get("history", []) if m.get("role") == "user"][-1:]
    query = q if len(q) > 40 or not prev_user else f"{prev_user[0]} {q}"  # short follow-ups inherit context
    k = 14 if state["intent"] == "repository" else 10
    items = await hybrid_search(query, state["repository_id"], state["branch"], k=k, file_paths=state.get("file_paths") or None)
    if state["intent"] == "repository" and not state.get("file_paths"):
        files = await hybrid_search(query, state["repository_id"], state["branch"], k=6, chunk_types=["file", "api", "model"])
        seen = {i.id for i in items}
        items += [f for f in files if f.id not in seen]
    return {"retrieved": items}


async def expand_graph(state: ChatState) -> ChatState:
    items = state["retrieved"]
    facts = relationship_facts(
        state["repository_id"], state["branch"], state["question"],
        [i.payload["filePath"] for i in items], [i.payload.get("symbolName", "").split(".")[-1] for i in items],
    )
    context, cites = build_context(items, get_settings().max_context_chars)
    return {"facts": facts, "context": context, "citations": [c.model_dump() for c in cites]}


def _evidence_only_answer(state: ChatState) -> str:
    cites = state["citations"]
    if not cites:
        return ("No LLM provider is configured and no matching code was found in the indexed repository for this question. "
                "Try different identifiers (function, file or model names).")
    lines = ["**Evidence-only mode** — no LLM provider is configured, so CodeMind is showing the most relevant "
             "retrieved code instead of a generated explanation.\n", "### Most relevant sources"]
    for c in cites[:8]:
        name = f" `{c['symbolName']}`" if c["symbolName"] else ""
        lines.append(f"- [{c['id']}] `{c['filePath']}:{c['startLine']}-{c['endLine']}` ({c['chunkType']}){name}")
    if state.get("facts"):
        lines.append("\n### Relationships from the architecture graph")
        lines.extend(state["facts"][:25])
    return "\n".join(lines)


async def generate(state: ChatState) -> ChatState:
    writer = get_stream_writer()
    writer({"type": "meta", "intent": state["intent"], "citations": state["citations"]})
    llm = get_llm()
    if llm is None:
        text = _evidence_only_answer(state)
        for tok in re.findall(r"\S+\s*|\n", text):
            writer({"type": "token", "text": tok})
        return {"answer": text, "usage": {"inputTokens": 0, "outputTokens": 0}, "mode": "evidence-only"}

    facts = "\n".join(state.get("facts", [])) or "(none found)"
    user_prompt = (
        f"Repository branch: {state['branch']}\n\n## Retrieved sources\n{state['context'] or '(no sources retrieved)'}\n\n"
        f"## Relationship facts from the architecture graph ([verified] = resolved from code, [inferred] = heuristic)\n{facts}\n\n"
        f"## Question\n{state['question']}\n\n"
        "Answer using the sources above with inline [S#] citations. End with a short 'Evidence' list mapping each cited id to file:lines, "
        "and if relevant a 'Follow-up questions' list with 2-3 suggestions."
    )
    history = [LLMMessage(m["role"], m["content"][:6000]) for m in state.get("history", [])[-8:] if m.get("role") in ("user", "assistant")]
    res = StreamResult()
    chunks: list[str] = []
    async for tok in llm.stream(system_prompt(state["intent"] if state["intent"] != "general" else "repository"),
                                history + [LLMMessage("user", user_prompt)], res):
        chunks.append(tok)
        writer({"type": "token", "text": tok})
    return {"answer": "".join(chunks), "mode": "llm", "usage": {"inputTokens": res.usage.input_tokens,
            "outputTokens": res.usage.output_tokens, "model": res.model, "provider": llm.name}}


async def verify_citations(state: ChatState) -> ChatState:
    from ..schemas import Citation

    cites = [Citation(**c) for c in state["citations"]]
    used, bogus = validate_citations(state["answer"], cites)
    if state.get("mode") == "evidence-only":
        used = cites[:8]
    if bogus:
        writer = get_stream_writer()
        note = f"\n\n> ⚠️ The model referenced source ids that were not retrieved ({', '.join(bogus)}); treat those statements as unverified."
        writer({"type": "token", "text": note})
    return {"citations": [c.model_dump() for c in used], "unverified": bogus}


def _build():
    g = StateGraph(ChatState)
    g.add_node("route_intent", route_intent)
    g.add_node("retrieve", retrieve)
    g.add_node("expand_graph", expand_graph)
    g.add_node("generate", generate)
    g.add_node("verify_citations", verify_citations)
    g.add_edge(START, "route_intent")
    g.add_edge("route_intent", "retrieve")
    g.add_edge("retrieve", "expand_graph")
    g.add_edge("expand_graph", "generate")
    g.add_edge("generate", "verify_citations")
    g.add_edge("verify_citations", END)
    return g.compile()


CHAT_GRAPH = _build()


async def run_chat(repository_id: str, branch: str, question: str, history: list[dict],
                   file_paths: list[str] | None = None) -> AsyncIterator[dict]:
    final: dict = {}
    async for mode, chunk in CHAT_GRAPH.astream(
        {"repository_id": repository_id, "branch": branch, "question": question, "history": history, "file_paths": file_paths or []},
        stream_mode=["custom", "values"],
    ):
        if mode == "custom":
            yield chunk
        else:
            final = chunk
    yield {"type": "done", "intent": final.get("intent"), "mode": final.get("mode"), "usage": final.get("usage", {}),
           "citations": final.get("citations", []), "unverifiedCitations": final.get("unverified", [])}
