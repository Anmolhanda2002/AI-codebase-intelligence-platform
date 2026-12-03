# Agent Architecture

Agents live in `apps/ai-engine/app/agents/`; HTTP routes (`app/api/routes.py`) only validate and delegate. LLM access goes through provider adapters (`app/llm/`): Anthropic (official SDK, default model `claude-opus-5-5`, server-side refusal fallback enabled), OpenAI (official SDK), Gemini (REST), and a deterministic **mock** used only in automated tests (`LLM_PROVIDER=mock`, rejected in production). Prompts are centralised in `agents/prompts.py` with shared grounding rules.

| # | Agent | Module | Orchestration | Works without an LLM? |
|---|---|---|---|---|
| 1 | Repository Understanding | `chat_agent.py` (intent `repository`) | LangGraph `route_intent → retrieve → expand_graph → generate → verify_citations` | Yes — evidence-only answers |
| 2 | Bug Detection | `scan_agent.py` (kind `bugs`) + `analyzers/rules.py` | LangGraph `static_rules → external_tools → llm_review → consolidate` | Yes — static rules |
| 3 | Security Analysis | `scan_agent.py` (kind `security`), OSV.dev, Bandit, Semgrep | same graph | Yes — rules + advisories |
| 4 | Performance | `scan_agent.py` (kind `performance`) incl. cross-file missing-index detection | same graph | Yes |
| 5 | Test Generation | `test_agent.py` | single grounded call (framework detection, existing-test style, related imports) | No — returns `LLM_NOT_CONFIGURED`; coverage-gap report is deterministic |
| 6 | Documentation | `docs_agent.py` | deterministic reference sections + optional grounded narrative | Partially — API/DB/env/module/dependency sections always |
| 7 | Code Impact Analysis | `impact_agent.py` + `graph/impact.py` | graph traversal, then grounded narrative | Yes — score and affected entities |
| 8 | Fix Recommendation | `patch_agent.py` | search/replace edits → validated → unified diff → Tree-sitter syntax check | No |
| — | Branch comparison | `compare_agent.py` | deterministic structural diff + optional summary | Yes |

The chat agent also routes to the bug/security/performance/impact/tests personas via a deterministic intent classifier so answers follow the right checklist (e.g. impact questions produce the 10-section report: definition, references, controllers, services, components, consumers, migration risks, tests, implementation, risk).

## Hallucination controls

- **Retrieval-only context**: never the whole repository; numbered sources with path:line headers.
- **Citation verification**: unknown `[S#]` ids are removed from citations and flagged in the answer.
- **AI findings must quote the line**: `llm_review` discards any finding whose `evidence` text does not appear within ±2 lines of the cited line; accepted ones are labelled `ai_inferred`.
- **Patches must apply exactly**: each search string must match the file exactly once; otherwise `INVALID_MODEL_OUTPUT`. Generated code is syntax-checked before approval is allowed.
- **Impact scores are explained**: the formula is returned with every result and states it is not a probability.
- **Static vs measured**: performance findings are labelled static estimates; nothing claims runtime measurements.

## Safety boundaries

- Agents never write to the connected repository. Patches/tests are applied by the API to an isolated copy (`WORKSPACE_DIR/patches/<id>`), with rollback.
- Repository code is never executed by analysis. Running tests requires `SANDBOX_DRIVER=docker`: network disabled, read-only root FS, all capabilities dropped, non-root user, CPU/memory/pid limits, timeout. Otherwise the API answers `SANDBOX_UNAVAILABLE`.
- Pull requests: admin role + explicit `confirm: true` + GitHub repo → **draft** PR on a new branch; no merges.
- Repository content is treated as untrusted input in every prompt (prompt-injection mitigation is tested).

## Adding an agent

1. Add a prompt to `agents/prompts.py`. 2. Implement the agent module (LangGraph `StateGraph` for multi-step flows). 3. Add a request model in `api/models.py` and a thin route. 4. Add an API-side module that authorizes, gathers context from the workspace, records usage and persists results. 5. Add mock-LLM fixtures and tests.
