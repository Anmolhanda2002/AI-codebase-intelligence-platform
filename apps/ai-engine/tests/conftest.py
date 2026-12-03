import os
import sys
import tempfile
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="codemind-ai-test-")
os.environ.update({
    "NODE_ENV": "test",
    "LLM_PROVIDER": "mock",
    "EMBEDDING_PROVIDER": "hash",
    "QDRANT_URL": "",
    "QDRANT_PATH": ":memory:",
    "KEYWORD_INDEX_PATH": os.path.join(_TMP, "kw.sqlite"),
    "AI_ENGINE_SERVICE_TOKEN": "test-service-token-123456789",
    "RERANKER": "lexical",
})
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest  # noqa: E402

FIXTURE = Path(__file__).resolve().parents[3] / "fixtures" / "sample-repo"


def load_fixture() -> dict[str, str]:
    return {p.relative_to(FIXTURE).as_posix(): p.read_text(encoding="utf-8") for p in sorted(FIXTURE.rglob("*")) if p.is_file()}


@pytest.fixture(scope="session")
def repo_files() -> dict[str, str]:
    return load_fixture()


@pytest.fixture(autouse=True, scope="session")
def _no_network_osv():
    """Dependency scanning calls osv.dev; tests stub it so CI is deterministic and offline."""
    async def fake(deps, timeout=20.0):
        return [], "stubbed in tests"
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr("app.agents.scan_agent.osv_scan", fake)
        yield


@pytest.fixture(autouse=True)
def _reset_mock_llm():
    from app.llm import mock_provider
    mock_provider.clear()
    yield
    mock_provider.clear()
