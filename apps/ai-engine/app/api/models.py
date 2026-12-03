"""Request bodies for the AI engine HTTP API."""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

from ..schemas import SourceFile

ID = Field(min_length=1, max_length=128)


class Scope(BaseModel):
    repositoryId: str = ID
    branch: str = Field(min_length=1, max_length=255)


class IndexRequest(Scope):
    projectId: str = ""
    commitSha: str = ""
    files: list[SourceFile] = Field(max_length=500)


class DeleteRequest(Scope):
    filePaths: Optional[list[str]] = None
    allBranches: bool = False


class GraphBuildRequest(Scope):
    repositoryName: str = "repository"
    files: list[dict]
    dependencies: list[dict] = Field(default_factory=list)


class ImpactRequest(Scope):
    target: str
    change: str = ""
    maxDepth: int = Field(4, ge=1, le=8)
    nodes: Optional[list[dict]] = None
    edges: Optional[list[dict]] = None


class RetrieveRequest(Scope):
    query: str = Field(min_length=1, max_length=4000)
    k: int = Field(10, ge=1, le=50)
    filePaths: Optional[list[str]] = None
    chunkTypes: Optional[list[str]] = None


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=50_000)


class ChatRequest(Scope):
    question: str = Field(min_length=1, max_length=8000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=40)
    filePaths: Optional[list[str]] = None


class AnalyzeRequest(BaseModel):
    kind: Literal["bugs", "security", "performance"]
    files: list[SourceFile] = Field(max_length=5000)
    useLlm: bool = True


class TestGenRequest(BaseModel):
    filePath: str
    content: str
    symbol: Optional[str] = None
    related: dict[str, str] = Field(default_factory=dict)
    existingTests: dict[str, str] = Field(default_factory=dict)
    manifests: dict[str, str] = Field(default_factory=dict)
    kinds: list[str] = Field(default_factory=lambda: ["unit", "edge"])


class CoverageRequest(BaseModel):
    analyses: list[dict]
    testContents: dict[str, str]


class DocsRequest(Scope):
    docType: str
    repositoryName: str = "repository"
    analyses: list[dict] = Field(default_factory=list)
    endpoints: list[dict] = Field(default_factory=list)
    models: list[dict] = Field(default_factory=list)
    dependencies: list[dict] = Field(default_factory=list)
    files: dict[str, str] = Field(default_factory=dict)


class PatchRequest(BaseModel):
    finding: dict
    files: dict[str, str]
    related: dict[str, str] = Field(default_factory=dict)
    instructions: str = Field("", max_length=4000)


class SyntaxCheckRequest(BaseModel):
    files: dict[str, str]


class CompareRequest(BaseModel):
    base: str
    head: str
    files: list[dict] = Field(max_length=3000)
    summarize: bool = True
