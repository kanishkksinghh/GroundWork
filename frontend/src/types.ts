export type RunStatus =
  | 'created'
  | 'mining'
  | 'checkpoint_1'
  | 'assumptions'
  | 'checkpoint_2'
  | 'brief'
  | 'completed'
  | 'failed'

export type RunMode = 'live' | 'sample'

export interface Idea {
  text: string
  target_customer: string
  context?: string | null
}

export interface Run {
  id: string
  idea: Idea
  status: RunStatus
  created_at: string
  mode: RunMode
}

export interface EvidenceSource {
  id: string
  kind: 'paste' | 'file' | 'hn' | 'stackexchange' | 'sample'
  title: string
  url: string | null
  created_at: string
}

export interface EvidenceChunk {
  id: string
  source_id: string
  text: string
  char_start: number
  char_end: number
}

export interface EvidenceMeta {
  char_count?: number
  chunks?: number
  pii_masked?: number
  injection_warning?: boolean
  file_type?: string
  filename?: string
  pages_read?: number | null
  pages_skipped?: number
  pages_total?: number
  sheets_read?: number | null
  sheets_skipped?: number
  rows_read?: number
  rows_skipped?: number
  cells_read?: number
  cells_skipped?: number
  chars_extracted?: number
  warnings?: string[]
  unit?: string
  available_sheets?: string[]
  selected_sheets?: string[]
  columns_by_sheet?: Record<string, string[]>
  selected_columns_by_sheet?: Record<string, string[]>
}

export interface EvidenceItem {
  source: EvidenceSource
  chunks: EvidenceChunk[]
  meta: EvidenceMeta
}

export interface PainPoint {
  id: string
  quote: string
  paraphrase: string
  source_id: string
  chunk_id: string
  char_start: number
  char_end: number
  severity: number
  verified: boolean
}

export interface DroppedQuote {
  quote: string
  paraphrase: string
  source_chunk_id: string
  severity: number
  reason: string
}

export type ClusterStatus = 'pending' | 'kept' | 'rejected' | 'merged'

export interface Cluster {
  id: string
  label: string
  summary: string
  pain_point_ids: string[]
  size: number
  avg_severity: number
  source_count: number
  status: ClusterStatus
  merged_into: string | null
  human_note: string | null
}

export type AssumptionCategory =
  | 'customer'
  | 'problem'
  | 'willingness_to_pay'
  | 'channel'
  | 'solution'
  | 'other'

export type AssumptionStrength = 'supported' | 'weak' | 'untested'
export type DecisionAction = 'pending' | 'accepted' | 'edited' | 'rejected'

export interface Assumption {
  id: string
  statement: string
  category: AssumptionCategory
  evidence_ids: string[]
  strength: AssumptionStrength
  strength_reason: string
  cheapest_test: string
  counter_argument: string | null
  decision: DecisionAction
  edited_statement: string | null
  decision_reason: string | null
}

export interface Brief {
  markdown: string
  generated_at: string
}

export interface DroppedProgressItem {
  quote: string
  reason: string
  paraphrase?: string
}

export interface ProgressEvent {
  id: string
  stage: string
  message: string
  timestamp: string
  dropped?: DroppedProgressItem[]
  [key: string]: unknown
}

export interface DecisionLogEntry {
  id: string
  run_id: string
  checkpoint: '1' | '2'
  target_id: string
  action: string
  reason: string
  timestamp: string
}

export interface UsageRecord {
  run_id: string
  step: string
  provider: string
  model: string
  prompt_tokens: number
  completion_tokens: number
  latency_ms: number
  cache_hit: boolean
  success: boolean
}

export interface PipelineState {
  pain_points: PainPoint[]
  dropped: DroppedQuote[]
  clusters: Cluster[]
  assumptions: Assumption[]
  brief: Brief | null
  counter_arguments: Record<string, string>
  risks: string[]
}

export interface RunState {
  run: Run
  evidence: EvidenceItem[]
  pipeline: PipelineState
  progress: ProgressEvent[]
  decisions: DecisionLogEntry[]
  ai_usage: UsageRecord[]
}

export interface AddEvidenceResult {
  source_id: string
  chunks: number
  pii_masked: number
  injection_warning: boolean
  meta?: EvidenceMeta
}

export interface AppConfig {
  idea_max_chars: number
  max_evidence_chars: number
  max_file_mb: number
  allowed_file_extensions: string[]
}
