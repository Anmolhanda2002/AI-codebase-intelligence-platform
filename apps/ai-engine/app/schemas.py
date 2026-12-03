"""Pydantic contracts shared by the AI engine's HTTP API and internal modules."""
from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

Severity = Literal["critical", "high", "medium", "low", "info"]
EvidenceType = Literal["verified", "static_analysis", "ai_inferred", "runtime_confirmed"]


class SourceFile(BaseModel):
    path: str
    content: str


class Symbol(BaseModel):
    name: str
    kind: str
    startLine: int
    endLine: int
    signature: str = ""
    params: str = ""
    returnType: str = ""
    exported: bool = False
    parent: Optional[str] = None
    calls: list[str] = Field(default_factory=list)
    extends: list[str] = Field(default_factory=list)
    implements: list[str] = Field(default_factory=list)
    doc: str = ""


class ImportRef(BaseModel):
    source: str
    names: list[str] = Field(default_factory=list)
    line: int
    external: bool = False


class Endpoint(BaseModel):
    method: str
    path: str
    line: int
    framework: str
    handlers: list[str] = Field(default_factory=list)
    middleware: list[str] = Field(default_factory=list)
    auth: bool = False
    validation: bool = False
    router: Optional[str] = None


class ApiCall(BaseModel):
    method: str
    path: str
    line: int
    client: str


class Mount(BaseModel):
    prefix: str
    target: str
    line: int


class ModelField(BaseModel):
    name: str
    type: str = ""
    required: bool = False
    unique: bool = False
    index: bool = False
    enum: list[str] = Field(default_factory=list)
    ref: Optional[str] = None
    default: Optional[str] = None


class ModelDef(BaseModel):
    name: str
    kind: str
    collection: str = ""
    line: int
    endLine: int
    fields: list[ModelField] = Field(default_factory=list)
    indexes: list[str] = Field(default_factory=list)


class ModelUsage(BaseModel):
    model: str
    operation: str
    line: int
    symbol: Optional[str] = None
    queryFields: list[str] = Field(default_factory=list)


class Chunk(BaseModel):
    key: str
    chunkType: Literal["file", "symbol", "api", "model", "window"]
    symbolName: str = ""
    startLine: int
    endLine: int
    text: str
    contentHash: str


class FileAnalysis(BaseModel):
    path: str
    language: str
    size: int
    lines: int
    contentHash: str
    purpose: str = ""
    isTest: bool = False
    parseErrors: bool = False
    symbols: list[Symbol] = Field(default_factory=list)
    imports: list[ImportRef] = Field(default_factory=list)
    exports: list[str] = Field(default_factory=list)
    unusedImports: list[str] = Field(default_factory=list)
    endpoints: list[Endpoint] = Field(default_factory=list)
    apiCalls: list[ApiCall] = Field(default_factory=list)
    mounts: list[Mount] = Field(default_factory=list)
    models: list[ModelDef] = Field(default_factory=list)
    modelUsages: list[ModelUsage] = Field(default_factory=list)
    chunks: list[Chunk] = Field(default_factory=list)


class Dependency(BaseModel):
    name: str
    version: str = ""
    ecosystem: str
    dev: bool = False
    manifest: str


class Finding(BaseModel):
    ruleId: str
    kind: Literal["bug", "security", "performance"]
    category: str
    title: str
    description: str
    severity: Severity
    confidence: Literal["high", "medium", "low"]
    filePath: str
    line: int
    endLine: int
    snippet: str = ""
    why: str = ""
    recommendation: str = ""
    suggestedTest: str = ""
    reproduction: str = ""
    detectionMethod: str
    evidenceType: EvidenceType
    fingerprint: str
    cwe: Optional[str] = None
    owasp: Optional[str] = None
    meta: dict[str, Any] = Field(default_factory=dict)


class GraphNode(BaseModel):
    id: str
    type: str
    label: str
    filePath: Optional[str] = None
    startLine: Optional[int] = None
    endLine: Optional[int] = None
    meta: dict[str, Any] = Field(default_factory=dict)


class GraphEdge(BaseModel):
    source: str
    target: str
    type: str
    resolved: bool = True
    confidence: Literal["verified", "inferred"] = "verified"
    meta: dict[str, Any] = Field(default_factory=dict)


class Citation(BaseModel):
    id: str
    filePath: str
    startLine: int
    endLine: int
    symbolName: str = ""
    chunkType: str = ""
    score: float = 0.0
    snippet: str = ""
