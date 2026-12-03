export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export interface User { _id: string; name: string; email: string; emailVerified: boolean; avatarUrl?: string }
export interface OrgSummary { id: string; name: string; slug: string; personal: boolean; role: 'viewer' | 'developer' | 'admin' | 'owner' }
export interface Me { user: User; organizations: OrgSummary[]; github: { connected: boolean; login?: string }; features: { githubOAuth: boolean } }

export interface IndexStageInfo { name: string; status: 'pending' | 'running' | 'done' | 'failed' | 'skipped'; message?: string; startedAt?: string; finishedAt?: string }
export interface RepositoryIndex {
  _id: string; status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'; stage: string; progress: number; branch: string; commitSha?: string;
  stages: IndexStageInfo[]; error?: { code: string; message: string }; stats?: Record<string, any>; logs?: { at: string; level: string; message: string }[];
  trigger: string; createdAt: string; startedAt?: string; finishedAt?: string; graphMetrics?: Record<string, any>; cycles?: string[][];
}
export interface Repository {
  _id: string; name: string; fullName: string; provider: 'github' | 'upload'; private: boolean; description?: string; defaultBranch: string;
  language?: string; htmlUrl?: string; status: 'pending' | 'indexing' | 'ready' | 'failed'; lastIndexedCommit?: string; lastIndexedAt?: string;
  stats: { files: number; symbols: number; functions: number; endpoints: number; models: number; chunks: number; languages: Record<string, number> };
  healthScore: number | null; organizationId: string; createdAt: string; updatedAt: string;
  latestIndex?: { id: string; status: RepositoryIndex['status']; stage: string; progress: number; branch: string; error?: { message: string } } | null;
}
export interface Branch { _id: string; name: string; isDefault: boolean; status: string; lastIndexedSha?: string; lastIndexedAt?: string }

export interface Citation { id: string; filePath: string; startLine: number; endLine: number; symbolName: string; chunkType: string; score: number; snippet: string }

export interface Finding {
  _id: string; kind: 'bug' | 'security' | 'performance'; ruleId: string; category: string; title: string; description?: string; severity: Severity;
  confidence: 'high' | 'medium' | 'low'; filePath: string; line: number; endLine: number; snippet?: string; why?: string; recommendation?: string;
  suggestedTest?: string; reproduction?: string; detectionMethod: string; evidenceType: 'verified' | 'static_analysis' | 'ai_inferred' | 'runtime_confirmed';
  status: 'open' | 'resolved' | 'ignored'; statusReason?: string; regressed?: boolean; cwe?: string; owasp?: string; meta?: Record<string, any>;
  firstSeenAt: string; lastSeenAt: string; occurrences: number; repositoryId: string; branch: string;
}
export interface Scan {
  _id: string; kind: Finding['kind']; status: 'queued' | 'running' | 'completed' | 'failed'; branch: string; counts?: Record<string, any>;
  tools?: Record<string, string>; error?: string; createdAt: string; startedAt?: string; finishedAt?: string; useLlm: boolean;
}

export interface GraphNode { id: string; type: string; label: string; filePath?: string; startLine?: number; endLine?: number; meta?: Record<string, any>; level?: number }
export interface GraphEdge { source: string; target: string; type: string; confidence: 'verified' | 'inferred'; resolved: boolean }

export interface CodePatch {
  _id: string; type: 'fix' | 'test'; summary?: string; explanation?: string; risk?: string; diff: string; status: string; branch: string; findingId?: string;
  files: { path: string; before: string; after: string }[]; staticChecks: { filePath: string; ok: boolean; syntaxErrorLines: number[] }[];
  testRun?: { status: string; reason?: string; output?: string } | null; testCode?: string; testFilePath?: string;
  pullRequest?: { number: number; url: string; branch: string } | null; history: { action: string; at: string; note?: string }[]; createdAt: string; repositoryId: string;
}

export interface TestGenerationItem {
  _id: string; filePath: string; symbol?: string; framework: string; testFilePath: string; code: string; originalCode?: string; status: 'draft' | 'approved' | 'applied';
  tests: { title: string; description: string; sourceFunction: string; type?: string; expectedBehavior: string; edgeCases: string[]; mocks: string[] }[];
  coverageGaps: string[]; runs: { status: string; output: string; durationMs: number }[]; createdAt: string;
}
