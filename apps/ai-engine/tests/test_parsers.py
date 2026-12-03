from app.parsers.deps import parse_manifest
from app.parsers.pipeline import analyze_file
from app.parsers.treesitter_extractor import syntax_errors


def test_js_symbols_and_calls(repo_files):
    fa = analyze_file("server/src/services/loadService.js", repo_files["server/src/services/loadService.js"])
    names = {s.name: s for s in fa.symbols}
    assert {"createLoad", "listLoadsWithCarriers", "updateStatus", "notifyCarriers"} <= set(names)
    assert names["createLoad"].startLine == 4 and names["createLoad"].endLine == 10
    assert "Load.create" in names["createLoad"].calls
    assert "createLoad" in fa.exports
    assert fa.purpose == "service"


def test_ts_interface_component_and_imports(repo_files):
    fa = analyze_file("client/src/components/LoadBoard.tsx", repo_files["client/src/components/LoadBoard.tsx"])
    assert any(s.name == "LoadBoard" and s.kind == "component" for s in fa.symbols)
    imp = next(i for i in fa.imports if i.source == "../api/loads")
    assert set(imp.names) == {"fetchLoads", "setLoadStatus", "Load"} and not imp.external
    api = analyze_file("client/src/api/loads.ts", repo_files["client/src/api/loads.ts"])
    assert any(s.kind == "interface" and s.name == "Load" for s in api.symbols)
    assert {(c.method, c.path) for c in api.apiCalls} == {("GET", "/api/loads"), ("POST", "/api/loads"), ("PATCH", "/api/loads/:param/status")}
    assert api.purpose == "api-client"


def test_express_endpoints_with_auth_detection(repo_files):
    fa = analyze_file("server/src/routes/loads.js", repo_files["server/src/routes/loads.js"])
    eps = {(e.method, e.path): e for e in fa.endpoints}
    assert eps[("POST", "/")].auth and eps[("POST", "/")].handlers == ["controller.createLoad"]
    assert not eps[("POST", "/search")].auth
    assert not eps[("DELETE", "/:id")].auth
    app = analyze_file("server/src/app.js", repo_files["server/src/app.js"])
    assert [(m.prefix, m.target) for m in app.mounts] == [("/api/loads", "loadsRouter")]


def test_mongoose_model_fields(repo_files):
    fa = analyze_file("server/src/models/Load.js", repo_files["server/src/models/Load.js"])
    m = fa.models[0]
    assert m.name == "Load" and m.collection == "loads"
    fields = {f.name: f for f in m.fields}
    assert fields["status"].enum == ["pending", "in_transit", "delivered", "cancelled"]
    assert fields["reference"].required and fields["reference"].unique
    assert fields["carrier"].ref == "Carrier"
    assert m.indexes == ["status: 1, createdAt: -1"]


def test_model_usage_query_fields(repo_files):
    fa = analyze_file("server/src/services/loadService.js", repo_files["server/src/services/loadService.js"])
    u = next(u for u in fa.modelUsages if u.symbol == "findByCustomer")
    assert u.model == "Load" and u.queryFields == ["customerEmail"]


def test_python_fastapi_and_sqlalchemy():
    src = '''from fastapi import APIRouter, Depends
from .db import Base
from sqlalchemy import Column, Integer, String

router = APIRouter()

class User(Base):
    __tablename__ = "users"
    id = Column(Integer, primary_key=True)
    email = Column(String, unique=True, nullable=False)

@router.get("/users/{user_id}")
async def get_user(user_id: int, current=Depends(get_current_user)):
    """Fetch a user."""
    return lookup(user_id)
'''
    fa = analyze_file("app/users.py", src)
    assert any(s.name == "get_user" and s.kind == "function" and "Fetch a user" in s.doc for s in fa.symbols)
    ep = fa.endpoints[0]
    assert (ep.method, ep.path, ep.handlers, ep.auth) == ("GET", "/users/{user_id}", ["get_user"], True)
    assert fa.models[0].name == "User" and fa.models[0].collection == "users"
    assert {f.name for f in fa.models[0].fields} == {"id", "email"}


def test_chunks_have_line_ranges_and_hashes(repo_files):
    fa = analyze_file("server/src/controllers/loadController.js", repo_files["server/src/controllers/loadController.js"])
    types = {c.chunkType for c in fa.chunks}
    assert {"file", "symbol"} <= types
    sym = next(c for c in fa.chunks if c.symbolName == "searchLoads")
    assert (sym.startLine, sym.endLine) == (18, 21)
    assert sym.text.startswith("// server/src/controllers/loadController.js:18-21")
    assert len(sym.contentHash) == 64


def test_manifest_parsing(repo_files):
    deps = parse_manifest("server/package.json", repo_files["server/package.json"])
    by = {d.name: d for d in deps}
    assert by["express"].version == "4.17.1" and by["jest"].dev and by["express"].ecosystem == "npm"


def test_syntax_check_detects_errors():
    assert syntax_errors("javascript", "function ok() { return 1; }") == []
    assert syntax_errors("javascript", "function broken( { return 1; ") != []


def test_malformed_input_does_not_crash():
    fa = analyze_file("weird.ts", "export const = => {{{{ ((( ")
    assert fa.parseErrors is True
    fa2 = analyze_file("binaryish.js", "\x00\x01\x02 garbage")
    assert fa2.language == "javascript"
