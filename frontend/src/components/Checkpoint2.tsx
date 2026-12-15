import { useMemo, useState } from 'react'

import type { Assumption, RunState } from '../types'
import type { DrawerTarget } from './EvidenceDrawer'

interface Checkpoint2Props {
  runState: RunState
  onDecide: (
    assumptionId: string,
    action: 'accept' | 'edit' | 'reject',
    reason: string,
    editedStatement?: string,
  ) => Promise<void>
  onContinue: () => void
  onOpenEvidence: (target: DrawerTarget) => void
}

function strengthClass(strength: Assumption['strength']): string {
  if (strength === 'supported') return 'chip chip-success'
  if (strength === 'weak') return 'chip chip-warning'
  return 'chip chip-neutral'
}

export function Checkpoint2({
  runState,
  onDecide,
  onContinue,
  onOpenEvidence,
}: Checkpoint2Props) {
  const { assumptions, pain_points: painPoints, counter_arguments: counterArguments } = runState.pipeline
  const painById = useMemo(() => {
    const map = new Map<string, (typeof painPoints)[number]>()
    for (const point of painPoints) map.set(point.id, point)
    return map
  }, [painPoints])

  const [reasonById, setReasonById] = useState<Record<string, string>>({})
  const [editOpenId, setEditOpenId] = useState<string | null>(null)
  const [draftById, setDraftById] = useState<Record<string, string>>({})
  const [errorById, setErrorById] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)

  const decidedCount = assumptions.filter((item) => item.decision !== 'pending').length
  const pendingCount = assumptions.length - decidedCount
  const canContinue = assumptions.length > 0 && pendingCount === 0

  const submit = async (
    assumption: Assumption,
    action: 'accept' | 'edit' | 'reject',
    editedStatement?: string,
  ) => {
    const reason = (reasonById[assumption.id] ?? '').trim()
    if (reason.length < 5) {
      setErrorById((current) => ({
        ...current,
        [assumption.id]: 'Please give a reason of at least 5 characters.',
      }))
      return
    }
    if (action === 'edit' && !(editedStatement ?? '').trim()) {
      setErrorById((current) => ({
        ...current,
        [assumption.id]: 'Edited statement cannot be empty.',
      }))
      return
    }
    setErrorById((current) => ({ ...current, [assumption.id]: '' }))
    setBusyId(assumption.id)
    try {
      await onDecide(assumption.id, action, reason, editedStatement)
      setEditOpenId(null)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="panel" data-testid="checkpoint-2" aria-label="Checkpoint 2 assumptions">
      <div className="chip-row" style={{ justifyContent: 'space-between' }}>
        <div>
          <span className="eyebrow">Checkpoint 2 · Human decision</span>
          <h2 style={{ marginTop: 4 }}>Testable assumptions</h2>
        </div>
        <span className="chip chip-accent">Server-enforced gate</span>
      </div>
      <p className="server-note" style={{ marginTop: 8 }}>
        Rule on every assumption with a written reason. Quotes stay linked to their evidence and
        the brief cannot be generated until every row is decided.
      </p>

      <div style={{ marginTop: 12 }}>
        <div className="chip-row" style={{ justifyContent: 'space-between' }}>
          <span className="server-note">{decidedCount} of {assumptions.length} ruled on</span>
          <span className="server-note">{pendingCount} pending</span>
        </div>
        <div className="progress-track" style={{ marginTop: 6 }} aria-hidden="true">
          <div
            className="progress-fill"
            style={{ width: `${assumptions.length ? (decidedCount / assumptions.length) * 100 : 0}%` }}
          />
        </div>
      </div>

      <div className="cluster-grid" style={{ marginTop: 14 }}>
        {assumptions.map((assumption) => {
          const reason = reasonById[assumption.id] ?? ''
          const error = errorById[assumption.id]
          const editing = editOpenId === assumption.id
          const draft = draftById[assumption.id] ?? assumption.edited_statement ?? assumption.statement
          const decisionClass =
            assumption.decision === 'accepted'
              ? 'chip-success'
              : assumption.decision === 'edited'
                ? 'chip-accent'
                : assumption.decision === 'rejected'
                  ? 'chip-danger'
                  : 'chip-warning'
          const devil =
            assumption.counter_argument ||
            counterArguments[assumption.statement] ||
            counterArguments.sample ||
            ''
          return (
            <article className="assumption-card" key={assumption.id} data-testid="assumption-card">
              <div className="assumption-head">
                <div className="chip-row">
                  <span className={strengthClass(assumption.strength)}>{assumption.strength}</span>
                  <span className="chip chip-neutral">{assumption.category.replace(/_/g, ' ')}</span>
                  <span className={`chip ${decisionClass}`}>{assumption.decision}</span>
                </div>
              </div>

              {editing ? (
                <div className="assumption-form">
                  <label className="server-note" htmlFor={`edit-statement-${assumption.id}`}>
                    Edited statement
                  </label>
                  <textarea
                    id={`edit-statement-${assumption.id}`}
                    className="field-textarea"
                    value={draft}
                    onChange={(event) =>
                      setDraftById((current) => ({ ...current, [assumption.id]: event.target.value }))
                    }
                  />
                </div>
              ) : (
                <div>
                  <p className="assumption-statement">
                    {assumption.decision === 'edited' && assumption.edited_statement
                      ? assumption.edited_statement
                      : assumption.statement}
                  </p>
                  {assumption.decision === 'edited' && assumption.edited_statement && (
                    <p className="server-note" style={{ marginTop: 4 }}>
                      Original: <s>{assumption.statement}</s>
                    </p>
                  )}
                </div>
              )}

              <p className="server-note">
                <strong>Why this grade:</strong> {assumption.strength_reason}
              </p>

              <div>
                <p className="server-note" style={{ marginBottom: 5 }}>
                  Linked evidence
                </p>
                <div className="chip-row">
                  {assumption.evidence_ids.length === 0 && (
                    <span className="chip chip-neutral">No linked evidence</span>
                  )}
                  {assumption.evidence_ids.map((evidenceId) => {
                    const point = painById.get(evidenceId)
                    if (!point) {
                      return (
                        <span className="chip chip-neutral" key={evidenceId}>
                          {evidenceId}
                        </span>
                      )
                    }
                    return (
                      <button
                        type="button"
                        className="chip-button"
                        key={evidenceId}
                        onClick={() =>
                          onOpenEvidence({
                            sourceId: point.source_id,
                            chunkId: point.chunk_id,
                            quote: point.quote,
                            charStart: point.char_start,
                            charEnd: point.char_end,
                          })
                        }
                      >
                        Open quote #{evidenceId.split('_').pop()}
                      </button>
                    )
                  })}
                </div>
              </div>

              <p className="server-note">
                <strong>Cheapest test:</strong> {assumption.cheapest_test}
              </p>

              {assumption.decision_reason && (
                <p className="server-note">
                  <strong>Human reason:</strong> {assumption.decision_reason}
                </p>
              )}

              <details className="disclosure">
                <summary>Devil's advocate</summary>
                <p style={{ marginTop: 6 }}>
                  {devil ||
                    'Counter-arguments are generated with the brief after every assumption is decided; no extra model call runs during this checkpoint.'}
                </p>
              </details>

              <div className="assumption-form">
                <label className="server-note" htmlFor={`reason-${assumption.id}`}>
                  Reason (required, min 5 characters)
                </label>
                <textarea
                  id={`reason-${assumption.id}`}
                  className="field-textarea"
                  style={{ minHeight: 56 }}
                  value={reason}
                  placeholder="Why are you accepting, editing or rejecting this?"
                  onChange={(event) => {
                    const value = event.target.value
                    setReasonById((current) => ({ ...current, [assumption.id]: value }))
                    if (errorById[assumption.id]) {
                      setErrorById((current) => ({ ...current, [assumption.id]: '' }))
                    }
                  }}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `reason-error-${assumption.id}` : undefined}
                />
                {error && (
                  <span className="form-error" id={`reason-error-${assumption.id}`} role="alert">
                    {error}
                  </span>
                )}
                <div className="assumption-buttons">
                  {editing ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-small btn-primary"
                        disabled={busyId === assumption.id}
                        onClick={() => submit(assumption, 'edit', draft)}
                      >
                        Save edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busyId === assumption.id}
                        onClick={() => setEditOpenId(null)}
                      >
                        Cancel edit
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-small btn-primary"
                        disabled={busyId === assumption.id}
                        onClick={() => submit(assumption, 'accept')}
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busyId === assumption.id}
                        onClick={() => {
                          setEditOpenId(assumption.id)
                          setDraftById((current) => ({
                            ...current,
                            [assumption.id]:
                              current[assumption.id] ?? assumption.edited_statement ?? assumption.statement,
                          }))
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-small btn-danger"
                        disabled={busyId === assumption.id}
                        onClick={() => submit(assumption, 'reject')}
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>

      <div className="checkpoint-footer">
        <div className="chip-row">
          <span className="chip chip-neutral">{decidedCount} decided</span>
          <span className="chip chip-warning">{pendingCount} pending</span>
        </div>
        <div className="chip-row">
          {!canContinue && (
            <span className="server-note">Rule on all assumptions before generating the brief.</span>
          )}
          <button
            type="button"
            className="btn btn-primary"
            data-testid="continue-brief"
            disabled={!canContinue}
            onClick={onContinue}
          >
            Generate validation brief
          </button>
        </div>
      </div>
    </section>
  )
}
