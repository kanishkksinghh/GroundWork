import type {
  AddEvidenceResult,
  AppConfig,
  Run,
  RunState,
} from './types'

export class ApiError extends Error {
  status: number
  detail: string
  retryAfterSeconds: number | null
  offline: boolean

  constructor(
    message: string,
    options: {
      status?: number
      detail?: string
      retryAfterSeconds?: number | null
      offline?: boolean
    } = {},
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = options.status ?? 0
    this.detail = options.detail ?? message
    this.retryAfterSeconds = options.retryAfterSeconds ?? null
    this.offline = options.offline ?? false
  }
}

function parseRetryAfter(response: Response): number | null {
  const header = response.headers.get('retry-after')
  if (!header) return null
  const seconds = Number(header)
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds))
  const date = Date.parse(header)
  if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000))
  return null
}

async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ApiError('You appear to be offline. Check your connection and retry.', {
      offline: true,
    })
  }

  let response: Response
  try {
    response = await fetch(path, init)
  } catch {
    throw new ApiError('Could not reach the Groundwork server. Check your connection and retry.', {
      offline: typeof navigator !== 'undefined' && navigator.onLine === false,
    })
  }

  let payload: unknown = null
  const contentType = response.headers.get('content-type') ?? ''
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
  } else {
    try {
      payload = await response.text()
    } catch {
      payload = null
    }
  }

  if (!response.ok) {
    const detail =
      (payload && typeof payload === 'object' && 'detail' in payload
        ? String((payload as { detail: unknown }).detail)
        : typeof payload === 'string' && payload
          ? payload
          : `Request failed (${response.status})`)

    if (response.status === 429) {
      const retryAfter = parseRetryAfter(response)
      throw new ApiError(
        retryAfter !== null
          ? `Free models are busy. Retrying in ${retryAfter}s.`
          : 'Free models are busy. Please retry in a moment.',
        { status: 429, detail, retryAfterSeconds: retryAfter },
      )
    }

    throw new ApiError(detail, { status: response.status, detail })
  }

  return payload as T
}

function formBody(values: Record<string, string | boolean | null | undefined>): URLSearchParams {
  const body = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined) continue
    body.set(key, String(value))
  }
  return body
}

export async function fetchConfig(): Promise<AppConfig> {
  return apiRequest<AppConfig>('/api/config')
}

export async function createRun(input: {
  text: string
  targetCustomer: string
  context?: string
  mode?: 'sample' | 'live'
  includeSampleEvidence?: boolean
}): Promise<Run> {
  return apiRequest<Run>('/api/runs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      text: input.text,
      target_customer: input.targetCustomer,
      context: input.context ?? null,
      mode: input.mode ?? 'sample',
      include_sample_evidence: input.includeSampleEvidence ?? false,
    }),
  })
}

export async function updateRun(
  runId: string,
  input: { text?: string; targetCustomer?: string },
): Promise<Run> {
  return apiRequest<Run>(`/api/runs/${encodeURIComponent(runId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      text: input.text,
      target_customer: input.targetCustomer,
    }),
  })
}

export async function fetchRunState(runId: string): Promise<RunState> {
  return apiRequest<RunState>(`/api/runs/${encodeURIComponent(runId)}/state`)
}

export async function addEvidencePaste(
  runId: string,
  text: string,
  title: string,
): Promise<AddEvidenceResult> {
  return apiRequest<AddEvidenceResult>(`/api/runs/${encodeURIComponent(runId)}/evidence`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({ text, title }),
  })
}

export async function addEvidenceFile(
  runId: string,
  file: File,
  options: {
    sheetName?: string
    columns?: string[]
    replaceSourceId?: string
  } = {},
): Promise<AddEvidenceResult> {
  const form = new FormData()
  form.set('file', file)
  if (options.sheetName) form.set('sheet_name', options.sheetName)
  if (options.columns && options.columns.length > 0) {
    form.set('columns', options.columns.join(','))
  }
  if (options.replaceSourceId) form.set('replace_source_id', options.replaceSourceId)
  return apiRequest<AddEvidenceResult>(`/api/runs/${encodeURIComponent(runId)}/evidence/file`, {
    method: 'POST',
    body: form,
  })
}

export async function addSampleEvidence(runId: string): Promise<AddEvidenceResult> {
  return apiRequest<AddEvidenceResult>(
    `/api/runs/${encodeURIComponent(runId)}/evidence/sample`,
    { method: 'POST' },
  )
}

export async function deleteEvidence(runId: string, sourceId: string): Promise<void> {
  await apiRequest<{ status: string }>(
    `/api/runs/${encodeURIComponent(runId)}/evidence/${encodeURIComponent(sourceId)}`,
    { method: 'DELETE' },
  )
}

export async function mineRun(runId: string): Promise<{
  pain_points: number
  dropped: number
  clusters: number
}> {
  return apiRequest(`/api/runs/${encodeURIComponent(runId)}/mine`, { method: 'POST' })
}

export async function decideCluster(
  runId: string,
  clusterId: string,
  action: 'keep' | 'reject' | 'merge' | 'rename',
  payload: { note?: string; mergeTarget?: string; label?: string } = {},
): Promise<void> {
  await apiRequest(`/api/runs/${encodeURIComponent(runId)}/clusters/${encodeURIComponent(clusterId)}/decision`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      action,
      note: payload.note,
      merge_target: payload.mergeTarget,
      label: payload.label,
    }),
  })
}

export async function generateAssumptions(runId: string): Promise<{ assumptions: number }> {
  return apiRequest(`/api/runs/${encodeURIComponent(runId)}/generate-assumptions`, {
    method: 'POST',
  })
}

export async function decideAssumption(
  runId: string,
  assumptionId: string,
  action: 'accept' | 'edit' | 'reject',
  reason: string,
  editedStatement?: string,
): Promise<void> {
  await apiRequest(
    `/api/runs/${encodeURIComponent(runId)}/assumptions/${encodeURIComponent(assumptionId)}/decision`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody({
        action,
        reason,
        edited_statement: editedStatement,
      }),
    },
  )
}

export async function generateBrief(runId: string): Promise<{
  brief: string
  full_length: number
}> {
  return apiRequest(`/api/runs/${encodeURIComponent(runId)}/brief`, { method: 'POST' })
}

export function errorToAssistantMessage(error: unknown): {
  message: string
  code: string
  retryAfterSeconds: number | null
} {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return {
        message: error.message,
        code: 'rate_limited',
        retryAfterSeconds: error.retryAfterSeconds,
      }
    }
    if (error.offline || error.status === 0) {
      return { message: error.message, code: 'offline', retryAfterSeconds: null }
    }
    return { message: error.detail || error.message, code: `http_${error.status}`, retryAfterSeconds: null }
  }
  if (error instanceof TypeError) {
    return {
      message: 'Could not reach the Groundwork server. Check your connection and retry.',
      code: 'offline',
      retryAfterSeconds: null,
    }
  }
  return {
    message: error instanceof Error ? error.message : 'Something went wrong. Please retry.',
    code: 'unknown',
    retryAfterSeconds: null,
  }
}
