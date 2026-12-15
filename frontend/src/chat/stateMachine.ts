import type { RunState } from '../types'

export type ChatPhase =
  | 'askIdea'
  | 'askCustomer'
  | 'creatingRun'
  | 'askEvidence'
  | 'review'
  | 'mining'
  | 'checkpoint1'
  | 'generatingAssumptions'
  | 'checkpoint2'
  | 'generatingBrief'
  | 'completed'
  | 'error'

export type PendingOperation =
  | 'createRun'
  | 'addEvidence'
  | 'sampleEvidence'
  | 'uploadEvidence'
  | 'mine'
  | 'assumptions'
  | 'brief'
  | null

export type EditField = 'idea' | 'customer' | 'evidence'

export interface ChatMessage {
  id: string
  role: 'assistant' | 'user'
  text: string
  tone?: 'normal' | 'error' | 'success'
}

export interface ChatErrorState {
  message: string
  code: string
  retryPhase: ChatPhase
  retryOperation: PendingOperation
  retryAfterSeconds: number | null
}

export interface ChatState {
  phase: ChatPhase
  idea: string
  targetCustomer: string
  runId: string | null
  evidenceCount: number
  evidenceTitles: string[]
  sampleSelected: boolean
  editingField: EditField | null
  messages: ChatMessage[]
  error: ChatErrorState | null
  pendingOperation: PendingOperation
  lastInputError: string | null
  ideaMaxChars: number | null
  configLoaded: boolean
  offerIdeaOrEvidence: boolean
  pendingEvidenceTexts: string[]
}

export type ChatAction =
  | { type: 'CONFIG_LOADED'; ideaMaxChars: number }
  | { type: 'USE_AS_IDEA' }
  | { type: 'ADD_LONG_IDEA_AS_EVIDENCE' }
  | { type: 'SUBMIT_TEXT'; text: string }
  | { type: 'SUBMIT_EVIDENCE_TEXT'; text: string }
  | { type: 'FILE_SUBMITTED'; filename: string }
  | { type: 'FILES_SUBMITTED'; filenames: string[] }
  | { type: 'SELECT_SAMPLE' }
  | {
      type: 'EVIDENCE_ADDED'
      title: string
      charCount?: number
      piiMasked?: number
      injectionWarning?: boolean
      more?: boolean
    }
  | { type: 'EVIDENCE_REPLACED'; title: string }
  | { type: 'EVIDENCE_REMOVED'; title: string }
  | { type: 'REVIEW' }
  | { type: 'EDIT_FIELD'; field: EditField }
  | { type: 'CONFIRM_START' }
  | { type: 'RUN_CREATED'; runId: string }
  | { type: 'MINING_DONE'; painPoints?: number; dropped?: number; clusters?: number }
  | { type: 'CLUSTER_CONTINUE' }
  | { type: 'ASSUMPTIONS_DONE'; assumptions?: number }
  | { type: 'ASSUMPTION_CONTINUE' }
  | { type: 'BRIEF_DONE' }
  | {
      type: 'ERROR'
      message: string
      code?: string
      retryAfterSeconds?: number | null
    }
  | { type: 'RETRY' }
  | { type: 'RESET' }

function nextId(state: ChatState): string {
  return `msg_${state.messages.length}`
}

function withMessage(
  state: ChatState,
  role: 'assistant' | 'user',
  text: string,
  tone: ChatMessage['tone'] = 'normal',
): ChatState {
  return {
    ...state,
    messages: [...state.messages, { id: nextId(state), role, text, tone }],
  }
}

function withAssistant(state: ChatState, text: string, tone: ChatMessage['tone'] = 'normal'): ChatState {
  return withMessage(state, 'assistant', text, tone)
}

function withUser(state: ChatState, text: string): ChatState {
  return withMessage(state, 'user', text)
}

function invalid(state: ChatState, message: string): ChatState {
  const last = state.messages[state.messages.length - 1]
  if (last?.role === 'assistant' && last.tone === 'error' && last.text === message) {
    return { ...state, lastInputError: message }
  }
  const next = withAssistant(state, message, 'error')
  return { ...next, lastInputError: message }
}

function clearErrors(state: ChatState): ChatState {
  return { ...state, lastInputError: null, error: null }
}

const GREETING =
  "Hi, I'm Groundwork. I'll help you turn raw customer evidence into a testable validation brief. What startup idea do you want to validate?"

const ASK_CUSTOMER =
  'Got it. Who is the target customer for this idea? Be specific about the role or segment.'

const ASK_EVIDENCE =
  'Now add evidence so I can ground every claim. Paste customer feedback below, attach a .pdf, .docx, .doc, .xlsx or .xls file with the paperclip, or choose the sample evidence.'

function evidencePromptFor(state: ChatState): string {
  if (state.editingField === 'evidence') {
    return 'Add more evidence or use the sample, then choose Review evidence when you are ready. Your existing sources are still saved.'
  }
  return ASK_EVIDENCE
}

function summaryText(state: ChatState): string {
  return `Here is what I have:\n\nIdea: ${state.idea}\nTarget customer: ${state.targetCustomer}\nEvidence: ${state.evidenceCount} source${state.evidenceCount === 1 ? '' : 's'}${state.evidenceTitles.length ? ` (${state.evidenceTitles.join(', ')})` : ''}.\n\nStart mining?`
}

function evidenceAddedText(action: Extract<ChatAction, { type: 'EVIDENCE_ADDED' }>): string {
  const bits = [`Added "${action.title}"`]
  if (typeof action.charCount === 'number') bits.push(`${action.charCount.toLocaleString()} characters`)
  if (typeof action.piiMasked === 'number' && action.piiMasked > 0) {
    bits.push(`${action.piiMasked} PII item${action.piiMasked === 1 ? '' : 's'} masked`)
  }
  if (action.injectionWarning) bits.push('injection-like text flagged')
  return `${bits.join(' · ')}. You can add another source or review the evidence when ready.`
}

export function createInitialChatState(): ChatState {
  const base: ChatState = {
    phase: 'askIdea',
    idea: '',
    targetCustomer: '',
    runId: null,
    evidenceCount: 0,
    evidenceTitles: [],
    sampleSelected: false,
    editingField: null,
    messages: [],
    error: null,
    pendingOperation: null,
    lastInputError: null,
    ideaMaxChars: null,
    configLoaded: false,
    offerIdeaOrEvidence: false,
    pendingEvidenceTexts: [],
  }
  return withAssistant(base, GREETING)
}

function summaryMessage(state: ChatState): ChatState {
  return withAssistant(clearErrors({ ...state, editingField: null, phase: 'review' }), summaryText(state))
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'CONFIG_LOADED':
      return {
        ...state,
        ideaMaxChars: action.ideaMaxChars,
        configLoaded: true,
      }

    case 'USE_AS_IDEA': {
      if (state.phase !== 'askCustomer' || !state.offerIdeaOrEvidence) return state
      return clearErrors({ ...state, offerIdeaOrEvidence: false })
    }

    case 'ADD_LONG_IDEA_AS_EVIDENCE': {
      if (state.phase !== 'askCustomer' || !state.offerIdeaOrEvidence || !state.idea.trim()) {
        return state
      }
      const next = clearErrors({
        ...state,
        phase: 'askIdea' as ChatPhase,
        idea: '',
        offerIdeaOrEvidence: false,
        pendingEvidenceTexts: [...state.pendingEvidenceTexts, state.idea],
      })
      return withAssistant(
        next,
        'Saved that text to add as evidence. Now tell me your startup idea in a sentence or two.',
      )
    }

    case 'RESET':
      return createInitialChatState()

    case 'RETRY': {
      if (!state.error) return state
      const retryPhase = state.error.retryPhase
      const retryOperation = state.error.retryOperation
      const cleared: ChatState = {
        ...state,
        phase: retryPhase,
        error: null,
        lastInputError: null,
        pendingOperation: retryOperation,
      }
      return withAssistant(cleared, 'Retrying that step now.')
    }

    case 'ERROR': {
      const message = action.message || 'Something went wrong. Please retry.'
      const error: ChatErrorState = {
        message,
        code: action.code ?? 'unknown',
        retryPhase: state.phase,
        retryOperation: state.pendingOperation,
        retryAfterSeconds: action.retryAfterSeconds ?? null,
      }
      const next = withAssistant(
        { ...state, phase: 'error', error, pendingOperation: null },
        `I couldn't finish that step: ${message}`,
        'error',
      )
      return next
    }

    case 'SUBMIT_TEXT': {
      const text = action.text.trim()
      if (state.phase === 'askIdea') {
        const raw = action.text
        if (!text) return invalid(state, 'Please describe your startup idea before we continue.')
        const limit = state.ideaMaxChars
        if (limit !== null && raw.length > limit) {
          return invalid(
            state,
            `That idea is too long. Please keep it to ${limit.toLocaleString('en-US')} characters or fewer.`,
          )
        }
        const base = withUser(clearErrors({ ...state, idea: raw }), raw)
        if (state.editingField === 'idea') {
          const next = summaryMessage(base)
          return { ...next, pendingOperation: null }
        }
        const next = withAssistant(base, ASK_CUSTOMER)
        return {
          ...next,
          idea: raw,
          phase: 'askCustomer',
          pendingOperation: null,
          editingField: null,
          offerIdeaOrEvidence: raw.length > 2000,
        }
      }

      if (state.phase === 'askCustomer') {
        if (!text) return invalid(state, 'Please tell me who the target customer is.')
        if (text.length > 200) {
          return invalid(state, 'That customer description is too long. Please keep it under 200 characters.')
        }
        const wasEditing = state.editingField === 'customer'
        const base = withUser(clearErrors({ ...state, targetCustomer: text, offerIdeaOrEvidence: false }), text)
        if (wasEditing) {
          const next = summaryMessage(base)
          return { ...next, pendingOperation: null }
        }
        const next = withAssistant(
          { ...base, phase: 'creatingRun', pendingOperation: 'createRun' },
          'Setting up your run so evidence can be attached securely.',
        )
        return next
      }

      if (state.phase === 'askEvidence') {
        // In evidence mode the composer text is treated as pasted evidence.
        return chatReducer(state, { type: 'SUBMIT_EVIDENCE_TEXT', text: action.text })
      }

      return state
    }

    case 'SUBMIT_EVIDENCE_TEXT': {
      if (state.phase !== 'askEvidence') return state
      const text = action.text.trim()
      if (!text) return invalid(state, 'Paste some evidence text, attach a file, or try the sample.')
      const preview = text.length > 140 ? `${text.slice(0, 140)}…` : text
      const next = withUser(clearErrors(state), preview)
      return { ...next, pendingOperation: 'addEvidence' }
    }

    case 'FILE_SUBMITTED': {
      if (state.phase !== 'askEvidence') return state
      const next = withUser(clearErrors(state), `Attached file: ${action.filename}`)
      return { ...next, pendingOperation: 'uploadEvidence' }
    }

    case 'SELECT_SAMPLE': {
      if (state.phase !== 'askEvidence') return state
      const next = withUser(clearErrors(state), 'Try the sample evidence')
      return { ...next, sampleSelected: true, pendingOperation: 'sampleEvidence' }
    }

    case 'EVIDENCE_ADDED': {
      if (state.phase !== 'askEvidence') return state
      if (state.evidenceTitles.includes(action.title)) {
        return {
          ...state,
          pendingOperation: action.more ? state.pendingOperation : null,
        }
      }
      const next = clearErrors({
        ...state,
        evidenceCount: state.evidenceCount + 1,
        evidenceTitles: [...state.evidenceTitles, action.title],
        pendingOperation: action.more ? state.pendingOperation : null,
      })
      return withAssistant(next, evidenceAddedText(action), 'success')
    }

    case 'EVIDENCE_REPLACED': {
      const next = clearErrors({ ...state, pendingOperation: null })
      return withAssistant(
        next,
        `Updated "${action.title}" with the new sheet/column selection.`,
        'success',
      )
    }

    case 'EVIDENCE_REMOVED': {
      const titles = state.evidenceTitles.filter((title) => title !== action.title)
      const removedCount = state.evidenceTitles.length - titles.length
      if (removedCount === 0) return state
      return {
        ...state,
        evidenceTitles: titles,
        evidenceCount: Math.max(0, state.evidenceCount - removedCount),
      }
    }

    case 'REVIEW': {
      if (state.phase !== 'askEvidence') return state
      if (state.pendingOperation) {
        return invalid(state, 'Wait for that upload to finish before reviewing.')
      }
      if (state.evidenceCount === 0) {
        return invalid(state, 'Add at least one evidence source before reviewing.')
      }
      const next = clearErrors({ ...state, phase: 'review', editingField: null })
      return withAssistant(next, summaryText(next))
    }

    case 'EDIT_FIELD': {
      if (state.phase !== 'review') return state
      const field = action.field
      const phase: ChatPhase =
        field === 'idea' ? 'askIdea' : field === 'customer' ? 'askCustomer' : 'askEvidence'
      const prompt =
        field === 'idea'
          ? 'Sure — what should the startup idea say instead?'
          : field === 'customer'
            ? 'Sure — who is the target customer instead?'
            : evidencePromptFor({ ...state, editingField: field })
      const next = clearErrors({ ...state, phase, editingField: field })
      return withAssistant(next, prompt)
    }

    case 'CONFIRM_START': {
      if (state.phase !== 'review') return state
      if (state.evidenceCount === 0) {
        return invalid(state, 'Add at least one evidence source before mining.')
      }
      const next = withAssistant(
        withUser(clearErrors({ ...state, editingField: null }), 'Start mining'),
        'Mining the evidence now. I will verify every quote before showing pain points.',
      )
      return { ...next, phase: 'mining', pendingOperation: 'mine' }
    }

    case 'RUN_CREATED': {
      if (!state.runId) {
        const next = {
          ...state,
          runId: action.runId,
          phase: 'askEvidence' as ChatPhase,
          pendingOperation: null,
          pendingEvidenceTexts: [],
        }
        return withAssistant(clearErrors(next), ASK_EVIDENCE)
      }
      return { ...state, runId: action.runId, pendingOperation: null, pendingEvidenceTexts: [] }
    }

    case 'MINING_DONE': {
      if (state.phase !== 'mining') return state
      const parts: string[] = []
      if (typeof action.painPoints === 'number') parts.push(`${action.painPoints} verified pain point${action.painPoints === 1 ? '' : 's'}`)
      if (typeof action.dropped === 'number') parts.push(`${action.dropped} dropped quote${action.dropped === 1 ? '' : 's'}`)
      if (typeof action.clusters === 'number') parts.push(`${action.clusters} cluster${action.clusters === 1 ? '' : 's'}`)
      const suffix = parts.length ? ` (${parts.join(', ')})` : ''
      const next = clearErrors({ ...state, phase: 'checkpoint1', pendingOperation: null })
      return withAssistant(next, `Mining is complete${suffix}. Checkpoint 1 is ready — review the clusters and keep, reject, merge or rename them.`, 'success')
    }

    case 'CLUSTER_CONTINUE': {
      if (state.phase !== 'checkpoint1') return state
      return { ...state, phase: 'generatingAssumptions', pendingOperation: 'assumptions' }
    }

    case 'ASSUMPTIONS_DONE': {
      if (state.phase !== 'generatingAssumptions') return state
      const count = typeof action.assumptions === 'number' ? ` (${action.assumptions})` : ''
      const next = clearErrors({ ...state, phase: 'checkpoint2', pendingOperation: null })
      return withAssistant(next, `Draft assumptions are ready${count}. Checkpoint 2 is next — accept, edit or reject each one with a reason.`, 'success')
    }

    case 'ASSUMPTION_CONTINUE': {
      if (state.phase !== 'checkpoint2') return state
      const next = withAssistant({ ...state, phase: 'generatingBrief', pendingOperation: 'brief' }, 'All assumptions are decided. Generating the validation brief now.')
      return clearErrors(next)
    }

    case 'BRIEF_DONE': {
      if (state.phase !== 'generatingBrief') return state
      const next = clearErrors({ ...state, phase: 'completed', pendingOperation: null })
      return withAssistant(next, 'Your validation brief is ready. Review it, copy the markdown, or download it as a file.', 'success')
    }

    default:
      return state
  }
}

export function restoreChatState(runState: RunState): ChatState {
  const { run, evidence, pipeline, progress } = runState
  let state: ChatState = {
    ...createInitialChatState(),
    idea: run.idea.text,
    targetCustomer: run.idea.target_customer,
    runId: run.id,
    evidenceCount: evidence.length,
    evidenceTitles: evidence.map((item) => item.source.title),
    sampleSelected: evidence.some((item) => item.source.kind === 'sample'),
    messages: [],
    error: null,
    pendingOperation: null,
    lastInputError: null,
    ideaMaxChars: null,
    configLoaded: false,
    offerIdeaOrEvidence: false,
    pendingEvidenceTexts: [],
  }

  const push = (role: 'assistant' | 'user', text: string, tone: ChatMessage['tone'] = 'normal'): void => {
    state = {
      ...state,
      messages: [...state.messages, { id: `msg_${state.messages.length}`, role, text, tone }],
    }
  }

  push('assistant', GREETING)
  push('user', run.idea.text)
  push('assistant', ASK_CUSTOMER)
  push('user', run.idea.target_customer)

  if (evidence.length === 0) {
    push('assistant', ASK_EVIDENCE)
    return { ...state, phase: 'askEvidence' }
  }

  push('assistant', ASK_EVIDENCE)
  for (const item of evidence) {
    const meta = item.meta ?? {}
    const bits = [`Added "${item.source.title}"`]
    if (typeof meta.char_count === 'number') bits.push(`${meta.char_count.toLocaleString()} characters`)
    if (typeof meta.pii_masked === 'number' && meta.pii_masked > 0) {
      bits.push(`${meta.pii_masked} PII item${meta.pii_masked === 1 ? '' : 's'} masked`)
    }
    if (meta.injection_warning) bits.push('injection-like text flagged')
    push('assistant', `${bits.join(' · ')}.`, 'success')
  }
  push('assistant', summaryText(state))

  if (pipeline.brief || run.status === 'completed') {
    push('user', 'Start mining')
    push('assistant', 'Mining the evidence now. I will verify every quote before showing pain points.')
    for (const event of progress) {
      push('assistant', event.message, 'success')
    }
    push('assistant', 'Mining is complete. Checkpoint 1 is ready — review the clusters and keep, reject, merge or rename them.', 'success')
    if (pipeline.clusters.length) {
      push('assistant', 'Draft assumptions are ready. Checkpoint 2 is next — accept, edit or reject each one with a reason.', 'success')
    }
    if (pipeline.assumptions.length) {
      push('assistant', 'All assumptions are decided. Generating the validation brief now.')
    }
    push('assistant', 'Your validation brief is ready. Review it, copy the markdown, or download it as a file.', 'success')
    return { ...state, phase: 'completed', pendingOperation: null }
  }

  if (pipeline.assumptions.length > 0) {
    push('user', 'Start mining')
    push('assistant', 'Mining the evidence now. I will verify every quote before showing pain points.')
    for (const event of progress) {
      push('assistant', event.message, 'success')
    }
    push('assistant', 'Mining is complete. Checkpoint 1 is ready — review the clusters and keep, reject, merge or rename them.', 'success')
    push('assistant', 'Draft assumptions are ready. Checkpoint 2 is next — accept, edit or reject each one with a reason.', 'success')
    return { ...state, phase: 'checkpoint2', pendingOperation: null }
  }

  if (pipeline.clusters.length > 0 || run.status === 'checkpoint_1') {
    push('user', 'Start mining')
    push('assistant', 'Mining the evidence now. I will verify every quote before showing pain points.')
    for (const event of progress) {
      push('assistant', event.message, 'success')
    }
    push('assistant', 'Mining is complete. Checkpoint 1 is ready — review the clusters and keep, reject, merge or rename them.', 'success')
    return { ...state, phase: 'checkpoint1', pendingOperation: null }
  }

  if (run.status === 'mining') {
    push('user', 'Start mining')
    return { ...state, phase: 'mining', pendingOperation: null }
  }

  return { ...state, phase: 'review', pendingOperation: null }
}

export function phasePrompt(phase: ChatPhase, state: ChatState): string {
  switch (phase) {
    case 'askIdea':
      return state.editingField === 'idea'
        ? 'Describe the updated idea…'
        : 'Describe your startup idea…'
    case 'askCustomer':
      return state.editingField === 'customer'
        ? 'Who is the updated customer?'
        : 'Who is this for?'
    case 'askEvidence':
      return 'Paste or attach evidence…'
    default:
      return 'Write a message…'
  }
}
