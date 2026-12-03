/** Shared domain constants and DTO types used by the API and web app. */

export const ROLES = ['viewer', 'developer', 'admin', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleRank = (r: Role): number => ROLES.indexOf(r);

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FINDING_KINDS = ['bug', 'security', 'performance'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const FINDING_STATUSES = ['open', 'resolved', 'ignored'] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export const EVIDENCE_TYPES = ['verified', 'static_analysis', 'ai_inferred', 'runtime_confirmed'] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number];

export const INDEX_STAGES = [
  'validation', 'metadata', 'discovery', 'filtering', 'parsing', 'embedding', 'graph', 'history', 'quality', 'complete',
] as const;
export type IndexStage = (typeof INDEX_STAGES)[number];

export type IndexStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type PatchStatus = 'proposed' | 'approved' | 'rejected' | 'applied' | 'rolled_back' | 'failed';
export type DocType = 'readme' | 'architecture' | 'api' | 'database' | 'modules' | 'onboarding' | 'environment' | 'deployment';

export interface ApiSuccess<T> { success: true; data: T; meta?: PageMeta }
export interface ApiFailure { success: false; error: { code: string; message: string; details?: unknown; requestId?: string } }
export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;
export interface PageMeta { page: number; pageSize: number; total: number; totalPages: number }

export interface Citation {
  id: string; filePath: string; startLine: number; endLine: number; symbolName: string; chunkType: string; score: number; snippet: string;
}

export interface IndexProgressEvent {
  repositoryId: string; indexId: string; branch: string; status: IndexStatus; stage: IndexStage; progress: number; message?: string;
}
