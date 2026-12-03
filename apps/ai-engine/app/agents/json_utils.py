import json
import re
from typing import Any


def extract_json(text: str) -> Any:
    """Parses the first JSON object/array in an LLM response (tolerates ```json fences and prose)."""
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    candidates = [fence.group(1)] if fence else []
    candidates.append(text)
    for cand in candidates:
        cand = cand.strip()
        for opener, closer in (("{", "}"), ("[", "]")):
            start = cand.find(opener)
            end = cand.rfind(closer)
            if start != -1 and end > start:
                try:
                    return json.loads(cand[start : end + 1])
                except json.JSONDecodeError:
                    continue
    raise ValueError("The model did not return valid JSON")


def numbered(content: str, max_lines: int = 600) -> str:
    lines = content.split("\n")
    out = [f"{i:>4}| {l}" for i, l in enumerate(lines[:max_lines], 1)]
    if len(lines) > max_lines:
        out.append(f"... ({len(lines) - max_lines} more lines truncated)")
    return "\n".join(out)
