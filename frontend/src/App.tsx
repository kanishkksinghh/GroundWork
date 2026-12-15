import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  addEvidenceFile,
  addEvidencePaste,
  addSampleEvidence,
  decideAssumption,
  decideCluster,
  deleteEvidence,
  errorToAssistantMessage,
  fetchConfig,
  fetchRunState,
  generateAssumptions,
  generateBrief,
  mineRun,
  createRun,
  updateRun,
} from './api'
import { BackgroundVideo } from './components/BackgroundVideo'
import { BriefCard } from './components/BriefCard'
import { Checkpoint1 } from './components/Checkpoint1'
import { Checkpoint2 } from './components/Checkpoint2'
import { CollapsibleText } from './components/CollapsibleText'
import { Composer, type QuickReply } from './components/Composer'
import { EvidenceDrawer, type DrawerTarget } from './components/EvidenceDrawer'
import { Header } from './components/Header'
import { WorkLog } from './components/WorkLog'
import {
  chatReducer,
  createInitialChatState,
  phasePrompt,
  restoreChatState,
  type ChatAction,
  type ChatMessage,
  type ChatState,
} from './chat/stateMachine'
import type { AddEvidenceResult, AppConfig, RunState } from './types'

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
}

const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.doc', '.xlsx', '.xls']

function AssistantBubble({
  message,
  instant,
  reducedMotion,
}: {
  message: ChatMessage
  instant: boolean
  reducedMotion: boolean
}) {
  const [typing, setTyping] = useState(message.role === 'assistant' && !instant && !reducedMotion)

  useEffect(() => {
    if (!typing) return
    const timer = window.setTimeout(() => setTyping(false), 260)
    return () => window.clearTimeout(timer)
  }, [typing])

  useEffect(() => {
    if (instant) setTyping(false)
  }, [instant])

  if (message.role === 'user') {
    return (
      <div className="message-row message-row-user">
        <div className="bubble bubble-user">
          <CollapsibleText text={message.text} />
        </div>
      </div>
    )
  }

  if (typing) {
    return (
      <div className="typing-row" data-testid="typing-indicator">
        <div className="typing-indicator" role="status">
          <span className="sr-only">Assistant is typing</span>
          <span className="typing-dot" />
          <span className="typing-dot" />
          <span className="typing-dot" />
        </div>
      </div>
    )
  }

  const toneClass =
    message.tone === 'error'
      ? ' bubble-error'
      : message.tone === 'success'
        ? ' bubble-success'
        : ''
  return (
    <div className="message-row message-row-assistant">
      <div className={`bubble bubble-assistant${toneClass}`}>
        <CollapsibleText text={message.text} />
      </div>
    </div>
  )
}

export default function App() {
  const [chat, setChat] = useState<ChatState>(() => createInitialChatState())
  const [runState, setRunState] = useState<RunState | null>(null)
  const [input, setInput] = useState('')
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null)
  const [editMenu, setEditMenu] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [actionBusy, setActionBusy] = useState(false)

  const failedEvidenceTextRef = useRef<string | null>(null)
  const failedUploadQueueRef = useRef<File[]>([])
  const uploadedFilesRef = useRef<Map<string, File>>(new Map())
  const configRef = useRef<AppConfig | null>(null)
  const skipTypingRef = useRef(false)
  const appShellRef = useRef<HTMLDivElement | null>(null)

  const dispatch = useCallback((action: ChatAction) => {
    setChat((current) => chatReducer(current, action))
  }, [])

  const loadConfig = useCallback(async () => {
    try {
      const loaded = await fetchConfig()
      configRef.current = loaded
      dispatch({ type: 'CONFIG_LOADED', ideaMaxChars: loaded.idea_max_chars })
    } catch (error) {
      const info = errorToAssistantMessage(error)
      dispatch({
        type: 'ERROR',
        message: `I couldn't load the app configuration: ${info.message}`,
        code: 'config',
        retryAfterSeconds: info.retryAfterSeconds,
      })
    }
  }, [dispatch])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig])

  useEffect(() => {
    const onOffline = () => {
      setOnline(false)
      setChat((current) =>
        current.phase === 'error'
          ? current
          : chatReducer(current, {
              type: 'ERROR',
              message: 'You appear to be offline. Reconnect and choose Retry.',
              code: 'offline',
            }),
      )
    }
    const onOnline = () => setOnline(true)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [])

  useEffect(() => {
    const scroller = appShellRef.current
    if (!scroller) return
    const frame = window.requestAnimationFrame(() => {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'auto' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [chat.messages.length, chat.phase, runState])

  useEffect(() => {
    const scroller = appShellRef.current
    if (!scroller || typeof ResizeObserver === 'undefined') return
    const content = scroller.querySelector('.app-main')
    if (!content) return
    let nearBottom = true
    const onScroll = () => {
      nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = new ResizeObserver(() => {
      if (nearBottom) {
        scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'auto' })
      }
    })
    observer.observe(content)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  const refreshState = useCallback(async (runId: string): Promise<RunState | null> => {
    try {
      const state = await fetchRunState(runId)
      setRunState(state)
      return state
    } catch {
      return null
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const runId = params.get('run')
    if (!runId) return
    setRestoring(true)
    let cancelled = false
    fetchRunState(runId)
      .then((state) => {
        if (cancelled) return
        skipTypingRef.current = true
        setRunState(state)
        const restored = restoreChatState(state)
        setChat(
          configRef.current
            ? chatReducer(restored, {
                type: 'CONFIG_LOADED',
                ideaMaxChars: configRef.current.idea_max_chars,
              })
            : restored,
        )
        window.setTimeout(() => {
          skipTypingRef.current = false
        }, 100)
      })
      .catch((error: unknown) => {
        if (cancelled) return
        const info = errorToAssistantMessage(error)
        setChat(
          chatReducer(createInitialChatState(), {
            type: 'ERROR',
            message: `I couldn't restore that run: ${info.message}`,
            code: info.code,
            retryAfterSeconds: info.retryAfterSeconds,
          }),
        )
        window.history.replaceState(null, '', '/')
      })
      .finally(() => {
        if (!cancelled) setRestoring(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const dispatchError = useCallback((error: unknown) => {
    const info = errorToAssistantMessage(error)
    dispatch({
      type: 'ERROR',
      message: info.message,
      code: info.code,
      retryAfterSeconds: info.retryAfterSeconds,
    })
  }, [dispatch])

  const finishEvidenceAdd = useCallback(
    async (
      runId: string,
      result: AddEvidenceResult,
      fallbackTitle: string,
      options: { more?: boolean } = {},
    ) => {
      const state = await refreshState(runId)
      const item = state?.evidence.find((entry) => entry.source.id === result.source_id)
      dispatch({
        type: 'EVIDENCE_ADDED',
        title: item?.source.title ?? fallbackTitle,
        charCount: item?.meta.char_count,
        piiMasked: item?.meta.pii_masked ?? result.pii_masked,
        injectionWarning: item?.meta.injection_warning ?? result.injection_warning,
        more: options.more,
      })
    },
    [dispatch, refreshState],
  )

  const performPaste = useCallback(
    async (runId: string, text: string) => {
      try {
        const result = await addEvidencePaste(runId, text, 'Pasted evidence')
        failedEvidenceTextRef.current = null
        await finishEvidenceAdd(runId, result, 'Pasted evidence')
      } catch (error) {
        failedEvidenceTextRef.current = text
        dispatchError(error)
      }
    },
    [dispatchError, finishEvidenceAdd],
  )

  const performUploadQueue = useCallback(
    async (runId: string, files: File[]) => {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        try {
          const result = await addEvidenceFile(runId, file)
          uploadedFilesRef.current.set(result.source_id, file)
          failedUploadQueueRef.current = []
          await finishEvidenceAdd(runId, result, file.name, {
            more: index < files.length - 1,
          })
        } catch (error) {
          failedUploadQueueRef.current = files.slice(index)
          dispatchError(error)
          return
        }
      }
    },
    [dispatchError, finishEvidenceAdd],
  )

  const performSample = useCallback(
    async (runId: string) => {
      try {
        const result = await addSampleEvidence(runId)
        await finishEvidenceAdd(runId, result, 'Sample Customer Feedback')
      } catch (error) {
        dispatchError(error)
      }
    },
    [dispatchError, finishEvidenceAdd],
  )

  useEffect(() => {
    if (!chat.pendingOperation) return
    if (chat.phase === 'creatingRun' && chat.pendingOperation === 'createRun' && !chat.runId) {
      let cancelled = false
      const pendingTexts = [...chat.pendingEvidenceTexts]
      const runCreate = async () => {
        try {
          const run = await createRun({
            text: chat.idea,
            targetCustomer: chat.targetCustomer,
            mode: 'sample',
            includeSampleEvidence: false,
          })
          if (cancelled) return
          window.history.replaceState(null, '', `/?run=${encodeURIComponent(run.id)}`)
          await refreshState(run.id)
          if (cancelled) return
          dispatch({ type: 'RUN_CREATED', runId: run.id })
          for (const text of pendingTexts) {
            if (cancelled) return
            await performPaste(run.id, text)
          }
        } catch (error) {
          if (!cancelled) dispatchError(error)
        }
      }
      void runCreate()
      return () => {
        cancelled = true
      }
    }

    if (!chat.runId) return
    const runId = chat.runId

    if (chat.phase === 'mining' && chat.pendingOperation === 'mine') {
      let cancelled = false
      const runMine = async () => {
        setActionBusy(true)
        try {
          const result = await mineRun(runId)
          if (cancelled) return
          await refreshState(runId)
          if (cancelled) return
          dispatch({
            type: 'MINING_DONE',
            painPoints: result.pain_points,
            dropped: result.dropped,
            clusters: result.clusters,
          })
        } catch (error) {
          if (!cancelled) dispatchError(error)
        } finally {
          if (!cancelled) setActionBusy(false)
        }
      }
      void runMine()
      return () => {
        cancelled = true
      }
    }

    if (chat.phase === 'generatingAssumptions' && chat.pendingOperation === 'assumptions') {
      let cancelled = false
      const runAssumptions = async () => {
        setActionBusy(true)
        try {
          const result = await generateAssumptions(runId)
          if (cancelled) return
          await refreshState(runId)
          if (cancelled) return
          dispatch({ type: 'ASSUMPTIONS_DONE', assumptions: result.assumptions })
        } catch (error) {
          if (!cancelled) dispatchError(error)
        } finally {
          if (!cancelled) setActionBusy(false)
        }
      }
      void runAssumptions()
      return () => {
        cancelled = true
      }
    }

    if (chat.phase === 'generatingBrief' && chat.pendingOperation === 'brief') {
      let cancelled = false
      const runBrief = async () => {
        setActionBusy(true)
        try {
          await generateBrief(runId)
          if (cancelled) return
          await refreshState(runId)
          if (cancelled) return
          dispatch({ type: 'BRIEF_DONE' })
        } catch (error) {
          if (!cancelled) dispatchError(error)
        } finally {
          if (!cancelled) setActionBusy(false)
        }
      }
      void runBrief()
      return () => {
        cancelled = true
      }
    }
  }, [
    chat.phase,
    chat.pendingOperation,
    chat.runId,
    chat.idea,
    chat.targetCustomer,
    chat.pendingEvidenceTexts,
    dispatch,
    dispatchError,
    performPaste,
    refreshState,
  ])

  const handleSend = () => {
    const rawInput = input
    if (!rawInput.trim() || actionBusy) return
    if (chat.phase === 'askIdea' || chat.phase === 'askCustomer') {
      const next = chatReducer(chat, { type: 'SUBMIT_TEXT', text: rawInput })
      setChat(next)
      if (!next.lastInputError) {
        setInput('')
        if (next.phase === 'review' && chat.runId) {
          setActionBusy(true)
          updateRun(chat.runId, { text: next.idea, targetCustomer: next.targetCustomer })
            .then(() => refreshState(chat.runId as string))
            .catch((error: unknown) => dispatchError(error))
            .finally(() => setActionBusy(false))
        }
      }
      return
    }
    if (chat.phase === 'askEvidence') {
      const next = chatReducer(chat, { type: 'SUBMIT_EVIDENCE_TEXT', text: rawInput })
      setChat(next)
      if (next.lastInputError) return
      setInput('')
      if (!next.runId) {
        dispatchError(new Error('No run is active yet. Please retry.'))
        return
      }
      void performPaste(next.runId, rawInput)
    }
  }

  const handleAttach = (files: File[]) => {
    if (chat.phase !== 'askEvidence' || !chat.runId || files.length === 0) return
    const invalid = files.filter(
      (file) => !ALLOWED_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension)),
    )
    if (invalid.length > 0) {
      dispatch({
        type: 'ERROR',
        message: `Unsupported file type for ${invalid.map((file) => file.name).join(', ')}. Attach only .pdf, .docx, .doc, .xlsx or .xls files.`,
        code: 'invalid_file',
      })
      return
    }
    const next = chatReducer(chat, {
      type: 'FILES_SUBMITTED',
      filenames: files.map((file) => file.name),
    })
    setChat(next)
    void performUploadQueue(chat.runId, files)
  }

  const handleSample = () => {
    if (chat.phase !== 'askEvidence' || !chat.runId) return
    const next = chatReducer(chat, { type: 'SELECT_SAMPLE' })
    setChat(next)
    if (next.lastInputError) return
    void performSample(chat.runId)
  }

  const handleReview = () => {
    const next = chatReducer(chat, { type: 'REVIEW' })
    setChat(next)
    setEditMenu(false)
  }

  const handleRetry = () => {
    if (!chat.error) return
    const operation = chat.error.retryOperation
    const errorCode = chat.error.code
    dispatch({ type: 'RETRY' })
    if (errorCode === 'config') {
      void loadConfig()
    } else if (operation === 'addEvidence' && chat.runId && failedEvidenceTextRef.current) {
      const text = failedEvidenceTextRef.current
      void performPaste(chat.runId, text)
    } else if (operation === 'uploadEvidence' && chat.runId && failedUploadQueueRef.current.length > 0) {
      const queue = failedUploadQueueRef.current
      void performUploadQueue(chat.runId, queue)
    } else if (operation === 'sampleEvidence' && chat.runId) {
      void performSample(chat.runId)
    }
  }

  const handleRemoveEvidence = async (sourceId: string, title: string) => {
    if (!chat.runId) return
    setActionBusy(true)
    try {
      await deleteEvidence(chat.runId, sourceId)
      uploadedFilesRef.current.delete(sourceId)
      await refreshState(chat.runId)
      dispatch({ type: 'EVIDENCE_REMOVED', title })
    } catch (error) {
      dispatchError(error)
    } finally {
      setActionBusy(false)
    }
  }

  const handleExcelSelection = async (
    sourceId: string,
    fileName: string,
    sheetName: string | undefined,
    columns: string[] | undefined,
  ) => {
    if (!chat.runId) return
    const file = uploadedFilesRef.current.get(sourceId)
    if (!file) return
    setActionBusy(true)
    try {
      const result = await addEvidenceFile(chat.runId, file, {
        sheetName,
        columns,
        replaceSourceId: sourceId,
      })
      uploadedFilesRef.current.delete(sourceId)
      uploadedFilesRef.current.set(result.source_id, file)
      await refreshState(chat.runId)
      dispatch({ type: 'EVIDENCE_REPLACED', title: fileName })
    } catch (error) {
      dispatchError(error)
    } finally {
      setActionBusy(false)
    }
  }

  const handleReset = () => {
    const reset = createInitialChatState()
    setChat(
      configRef.current
        ? chatReducer(reset, {
            type: 'CONFIG_LOADED',
            ideaMaxChars: configRef.current.idea_max_chars,
          })
        : reset,
    )
    setRunState(null)
    setInput('')
    setDrawer(null)
    setEditMenu(false)
    uploadedFilesRef.current.clear()
    failedUploadQueueRef.current = []
    window.history.replaceState(null, '', '/')
  }

  const handleDecideCluster = async (
    clusterId: string,
    action: 'keep' | 'reject' | 'merge' | 'rename',
    payload?: { note?: string; mergeTarget?: string; label?: string },
  ) => {
    if (!chat.runId) return
    setActionBusy(true)
    try {
      await decideCluster(chat.runId, clusterId, action, payload)
      await refreshState(chat.runId)
    } catch (error) {
      dispatchError(error)
    } finally {
      setActionBusy(false)
    }
  }

  const handleDecideAssumption = async (
    assumptionId: string,
    action: 'accept' | 'edit' | 'reject',
    reason: string,
    editedStatement?: string,
  ) => {
    if (!chat.runId) return
    setActionBusy(true)
    try {
      await decideAssumption(chat.runId, assumptionId, action, reason, editedStatement)
      await refreshState(chat.runId)
    } catch (error) {
      dispatchError(error)
    } finally {
      setActionBusy(false)
    }
  }

  const quickReplies: QuickReply[] = useMemo(() => {
    if (chat.phase === 'askCustomer' && chat.offerIdeaOrEvidence) {
      return [
        {
          label: 'Use as idea',
          onClick: () => dispatch({ type: 'USE_AS_IDEA' }),
        },
        {
          label: 'Add as evidence',
          onClick: () => dispatch({ type: 'ADD_LONG_IDEA_AS_EVIDENCE' }),
        },
      ]
    }
    if (chat.phase === 'askEvidence') {
      return [
        {
          label: 'Try the sample',
          onClick: handleSample,
          disabled: Boolean(chat.pendingOperation) || chat.evidenceTitles.includes('Sample Customer Feedback'),
        },
        {
          label: 'Review evidence',
          onClick: handleReview,
          disabled: Boolean(chat.pendingOperation) || chat.evidenceCount === 0,
        },
      ]
    }
    if (chat.phase === 'review') {
      if (editMenu) {
        return [
          { label: 'Edit idea', onClick: () => { dispatch({ type: 'EDIT_FIELD', field: 'idea' }); setEditMenu(false) } },
          { label: 'Edit customer', onClick: () => { dispatch({ type: 'EDIT_FIELD', field: 'customer' }); setEditMenu(false) } },
          { label: 'Change evidence', onClick: () => { dispatch({ type: 'EDIT_FIELD', field: 'evidence' }); setEditMenu(false) } },
        ]
      }
      return [
        { label: 'Confirm', onClick: () => dispatch({ type: 'CONFIRM_START' }) },
        { label: 'Edit', onClick: () => setEditMenu(true) },
      ]
    }
    if (chat.phase === 'error') {
      return [{ label: 'Retry', onClick: handleRetry }]
    }
    if (chat.phase === 'completed') {
      return [{ label: 'New run', onClick: handleReset }]
    }
    return []
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.phase, chat.offerIdeaOrEvidence, chat.pendingOperation, chat.evidenceTitles, chat.evidenceCount, editMenu, dispatch])

  const composerDisabled = !chat.configLoaded || !['askIdea', 'askCustomer', 'askEvidence'].includes(chat.phase)
  const canAttach = chat.phase === 'askEvidence' && !chat.pendingOperation && !actionBusy
  const busy = Boolean(chat.pendingOperation) || actionBusy
  const evidence = runState?.evidence ?? []
  const lastAssistantTypingInstant = skipTypingRef.current
  const reducedMotion = prefersReducedMotion()

  const showSourceList = ['askEvidence', 'review', 'error'].includes(chat.phase)
  const showWorkLog =
    Boolean(runState?.progress.length) &&
    ['mining', 'checkpoint1', 'generatingAssumptions', 'checkpoint2', 'generatingBrief', 'completed'].includes(chat.phase)
  const showReviewPanel = chat.phase === 'review'

  return (
    <>
      <BackgroundVideo />
      <Header usage={runState?.ai_usage ?? []} />

      <div className="app-shell" ref={appShellRef}>
        <main className="app-main">
          {!online && (
            <div className="offline-banner" role="status">
              You are offline. Reconnect and choose Retry if a step fails.
            </div>
          )}

          {restoring && (
            <section className="panel" aria-label="Restoring run">
              <p>Restoring your run from the server…</p>
            </section>
          )}

          <div className="thread" role="log" aria-live="polite" aria-relevant="additions text" aria-busy={busy}>
            {chat.messages.map((message) => (
              <AssistantBubble
                key={message.id}
                message={message}
                instant={lastAssistantTypingInstant}
                reducedMotion={reducedMotion}
              />
            ))}

            {showSourceList && (
              <section className="panel" data-testid="source-list" aria-label="Evidence sources">
                <div className="chip-row" style={{ justifyContent: 'space-between' }}>
                  <h2>Evidence sources</h2>
                  <span className="server-note">
                    {evidence.length} added · {evidence.reduce((sum, item) => sum + (item.meta.char_count ?? 0), 0).toLocaleString()} chars
                  </span>
                </div>
                {evidence.length === 0 ? (
                  <p className="muted" style={{ marginTop: 8, fontSize: '0.82rem' }}>
                    No evidence yet. Paste text in the composer, attach a .pdf, .docx, .doc, .xlsx or .xls file, or choose “Try the sample”.
                  </p>
                ) : (
                  <div className="evidence-list" style={{ marginTop: 12 }}>
                    {evidence.map((item) => {
                      const meta = item.meta ?? {}
                      const availableSheets = meta.available_sheets ?? []
                      const columnsBySheet = meta.columns_by_sheet ?? {}
                      const selectedSheets = meta.selected_sheets ?? []
                      const selectedColumnsBySheet = meta.selected_columns_by_sheet ?? {}
                      const isSpreadsheet =
                        meta.file_type === 'xlsx' || meta.file_type === 'xls'
                      const fileHandleAvailable = uploadedFilesRef.current.has(item.source.id)
                      const hasMultipleColumns = Object.values(columnsBySheet).some(
                        (columns) => columns.length > 1,
                      )
                      const showExcelChoice =
                        isSpreadsheet &&
                        fileHandleAvailable &&
                        (availableSheets.length > 1 || hasMultipleColumns)
                      const activeSheet =
                        selectedSheets.length === 1
                          ? selectedSheets[0]
                          : selectedSheets[0] ?? availableSheets[0]
                      const sheetColumns = activeSheet ? columnsBySheet[activeSheet] ?? [] : []
                      const selectedColumns = activeSheet
                        ? selectedColumnsBySheet[activeSheet] ?? sheetColumns
                        : []
                      const warnings = meta.warnings ?? []
                      const charsExtracted =
                        meta.chars_extracted ?? meta.char_count ?? 0
                      return (
                        <div className="evidence-card" key={item.source.id} data-testid="evidence-source">
                          <div className="evidence-card-head">
                            <span className="evidence-title">{item.source.title}</span>
                            <div className="chip-row">
                              <span className="chip chip-neutral">{item.source.kind}</span>
                              {meta.file_type && (
                                <span className="chip chip-accent">{meta.file_type.toUpperCase()}</span>
                              )}
                              {chat.phase === 'askEvidence' && !chat.pendingOperation && (
                                <button
                                  type="button"
                                  className="btn btn-small"
                                  onClick={() => void handleRemoveEvidence(item.source.id, item.source.title)}
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="chip-row">
                            <span className="chip chip-neutral">
                              {charsExtracted.toLocaleString()} chars extracted
                            </span>
                            {typeof meta.pages_read === 'number' && (
                              <span className="chip chip-neutral">
                                {meta.pages_read} page{meta.pages_read === 1 ? '' : 's'} read
                              </span>
                            )}
                            {typeof meta.sheets_read === 'number' && (
                              <span className="chip chip-neutral">
                                {meta.sheets_read} sheet{meta.sheets_read === 1 ? '' : 's'} read
                              </span>
                            )}
                            <span className="chip chip-neutral">{meta.chunks ?? item.chunks.length} chunks</span>
                            <span className="chip chip-neutral">
                              {meta.pii_masked ?? 0} PII masked
                            </span>
                            {meta.injection_warning ? (
                              <span className="chip chip-warning">Injection-like text flagged</span>
                            ) : (
                              <span className="chip chip-success">No injection flags</span>
                            )}
                            {warnings.map((warning) => (
                              <span className="chip chip-warning" key={warning}>{warning}</span>
                            ))}
                          </div>
                          {showExcelChoice && (
                            <div className="excel-choice" aria-label="Spreadsheet selection">
                              {availableSheets.length > 1 && (
                                <div className="chip-row">
                                  <span className="eyebrow">Sheets</span>
                                  <button
                                    type="button"
                                    className={`chip-button${selectedSheets.length > 1 ? ' chip-selected' : ''}`}
                                    disabled={actionBusy}
                                    aria-pressed={selectedSheets.length > 1}
                                    onClick={() => void handleExcelSelection(item.source.id, item.source.title, undefined, undefined)}
                                  >
                                    All sheets
                                  </button>
                                  {availableSheets.map((sheet) => (
                                    <button
                                      type="button"
                                      key={sheet}
                                      className={`chip-button${selectedSheets.length === 1 && selectedSheets[0] === sheet ? ' chip-selected' : ''}`}
                                      disabled={actionBusy}
                                      aria-pressed={selectedSheets.length === 1 && selectedSheets[0] === sheet}
                                      onClick={() => void handleExcelSelection(item.source.id, item.source.title, sheet, undefined)}
                                    >
                                      {sheet}
                                    </button>
                                  ))}
                                </div>
                              )}
                              {sheetColumns.length > 1 && activeSheet && (
                                <div className="chip-row">
                                  <span className="eyebrow">Columns</span>
                                  {sheetColumns.map((column) => {
                                    const selected = selectedColumns.includes(column)
                                    return (
                                      <button
                                        type="button"
                                        key={column}
                                        className={`chip-button${selected ? ' chip-selected' : ''}`}
                                        disabled={actionBusy}
                                        aria-pressed={selected}
                                        onClick={() => {
                                          const next = selected
                                            ? selectedColumns.filter((value) => value !== column)
                                            : [...selectedColumns, column]
                                          const columns = next.length > 0 ? next : sheetColumns
                                          void handleExcelSelection(
                                            item.source.id,
                                            item.source.title,
                                            selectedSheets.length === 1 ? activeSheet : activeSheet,
                                            columns,
                                          )
                                        }}
                                      >
                                        {column}
                                      </button>
                                    )
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                          <button
                            type="button"
                            className="chip-button"
                            onClick={() => setDrawer({ sourceId: item.source.id })}
                          >
                            View source
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            )}

            {showReviewPanel && (
              <section className="panel" data-testid="review-panel" aria-label="Review summary">
                <span className="eyebrow">Ready to mine</span>
                <h2 style={{ marginTop: 4 }}>Review your inputs</h2>
                <div className="review-grid" style={{ marginTop: 12 }}>
                  <div className="review-item">
                    <span className="eyebrow">Idea</span>
                    <p><CollapsibleText text={chat.idea} /></p>
                  </div>
                  <div className="review-item">
                    <span className="eyebrow">Target customer</span>
                    <p>{chat.targetCustomer}</p>
                  </div>
                  <div className="review-item">
                    <span className="eyebrow">Evidence</span>
                    <p>
                      {chat.evidenceCount} source{chat.evidenceCount === 1 ? '' : 's'}
                      {chat.evidenceTitles.length ? ` · ${chat.evidenceTitles.join(', ')}` : ''}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {showWorkLog && runState && (
              <WorkLog progress={runState.progress} mining={chat.phase === 'mining'} />
            )}

            {chat.phase === 'checkpoint1' && runState && (
              <Checkpoint1
                runState={runState}
                onDecide={handleDecideCluster}
                onContinue={() => {
                  dispatch({ type: 'CLUSTER_CONTINUE' })
                  setEditMenu(false)
                }}
                onOpenEvidence={(target) => setDrawer(target)}
              />
            )}

            {chat.phase === 'checkpoint2' && runState && (
              <Checkpoint2
                runState={runState}
                onDecide={handleDecideAssumption}
                onContinue={() => dispatch({ type: 'ASSUMPTION_CONTINUE' })}
                onOpenEvidence={(target) => setDrawer(target)}
              />
            )}

            {chat.phase === 'completed' && runState && <BriefCard runState={runState} />}
          </div>

          <footer className="disclosure-footer" id="ai-disclosure">
            Free-tier or open-weight models only · scripted chat intake makes no LLM calls · sample mode needs no API keys.
          </footer>
        </main>
      </div>

      {drawer && evidence.length > 0 && (
        <EvidenceDrawer evidence={evidence} target={drawer} onClose={() => setDrawer(null)} />
      )}

      <Composer
        value={input}
        onChange={setInput}
        onSubmit={handleSend}
        onAttach={handleAttach}
        placeholder={
          !chat.configLoaded
            ? 'Loading configuration…'
            : chat.phase === 'error'
              ? 'Choose Retry above to continue…'
              : composerDisabled
                ? 'Use the cards above to continue…'
                : phasePrompt(chat.phase, chat)
        }
        disabled={composerDisabled || restoring}
        canAttach={canAttach}
        quickReplies={quickReplies}
        busy={busy}
        ideaMaxChars={chat.ideaMaxChars}
        showIdeaCounter={chat.phase === 'askIdea'}
      />
    </>
  )
}
