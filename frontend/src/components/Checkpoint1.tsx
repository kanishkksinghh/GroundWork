import { useMemo, useState } from 'react'

import type { RunState } from '../types'
import type { DrawerTarget } from './EvidenceDrawer'

interface Checkpoint1Props {
  runState: RunState
  onDecide: (
    clusterId: string,
    action: 'keep' | 'reject' | 'merge' | 'rename',
    payload?: { note?: string; mergeTarget?: string; label?: string },
  ) => Promise<void>
  onContinue: () => void
  onOpenEvidence: (target: DrawerTarget) => void
}

export function Checkpoint1({
  runState,
  onDecide,
  onContinue,
  onOpenEvidence,
}: Checkpoint1Props) {
  const { clusters, pain_points: painPoints } = runState.pipeline
  const [mergeOpen, setMergeOpen] = useState<string | null>(null)
  const [mergeTarget, setMergeTarget] = useState<string>('')
  const [renameOpen, setRenameOpen] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const painById = useMemo(() => {
    const map = new Map<string, (typeof painPoints)[number]>()
    for (const point of painPoints) map.set(point.id, point)
    return map
  }, [painPoints])

  const pendingCount = clusters.filter((cluster) => cluster.status === 'pending').length
  const keptCount = clusters.filter((cluster) => cluster.status === 'kept').length
  const rejectedCount = clusters.filter((cluster) => cluster.status === 'rejected').length
  const canContinue = pendingCount === 0

  const runDecision = async (
    clusterId: string,
    action: 'keep' | 'reject' | 'merge' | 'rename',
    payload?: { note?: string; mergeTarget?: string; label?: string },
  ) => {
    setBusyId(clusterId)
    try {
      await onDecide(clusterId, action, payload)
      setMergeOpen(null)
      setRenameOpen(null)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <section className="panel" data-testid="checkpoint-1" aria-label="Checkpoint 1 pain point clusters">
      <div className="chip-row" style={{ justifyContent: 'space-between' }}>
        <div>
          <span className="eyebrow">Checkpoint 1 · Human decision</span>
          <h2 style={{ marginTop: 4 }}>Pain point clusters</h2>
        </div>
        <span className="chip chip-accent">Server-enforced gate</span>
      </div>
      <p className="server-note" style={{ marginTop: 8 }}>
        Every quote below was verified word-for-word in code. Keep, reject, merge or rename each
        cluster before continuing.
      </p>

      <div className="cluster-grid" style={{ marginTop: 14 }}>
        {clusters.length === 0 && (
          <p className="server-note">
            No pain-point clusters were found. You can continue to let the AI evaluate your idea
            directly.
          </p>
        )}
        {clusters.map((cluster) => {
          const points = cluster.pain_point_ids
            .map((id) => painById.get(id))
            .filter((point): point is NonNullable<typeof point> => Boolean(point))
          const others = clusters.filter((other) => other.id !== cluster.id)
          const statusClass =
            cluster.status === 'kept'
              ? 'chip-success'
              : cluster.status === 'rejected'
                ? 'chip-danger'
                : cluster.status === 'merged'
                  ? 'chip-neutral'
                  : 'chip-warning'
          return (
            <article className="cluster-card" key={cluster.id} data-testid="cluster-card">
              <div className="cluster-card-head">
                <div style={{ minWidth: 0 }}>
                  <h3>{cluster.label}</h3>
                  <p className="muted" style={{ fontSize: '0.8rem', marginTop: 4 }}>{cluster.summary}</p>
                </div>
                <span className={`chip ${statusClass}`}>{cluster.status}</span>
              </div>

              <div className="chip-row">
                <span className="chip chip-neutral">{cluster.size} pain point{cluster.size === 1 ? '' : 's'}</span>
                <span className="chip chip-neutral">{cluster.source_count} source{cluster.source_count === 1 ? '' : 's'}</span>
                <span className="chip chip-neutral">avg severity {cluster.avg_severity.toFixed(1)}/5</span>
                <span
                  className="severity-track"
                  role="img"
                  aria-label={`Average severity ${cluster.avg_severity.toFixed(1)} of 5`}
                >
                  <span
                    className="severity-fill"
                    style={{ width: `${Math.max(8, Math.min(100, (cluster.avg_severity / 5) * 100))}%` }}
                  />
                </span>
              </div>

              {points.slice(0, 2).map((point) => (
                <button
                  type="button"
                  className="quote-block"
                  key={point.id}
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
                  <span className="quote-text">“{point.quote}”</span>
                  <span className="quote-meta">
                    {point.verified && <span className="verified-badge">✓ Verified</span>}
                    <span>severity {point.severity}/5</span>
                    <span>open evidence</span>
                  </span>
                </button>
              ))}

              <div className="cluster-actions">
                <button
                  type="button"
                  className="btn btn-small btn-primary"
                  disabled={busyId === cluster.id}
                  onClick={() => runDecision(cluster.id, 'keep')}
                >
                  Keep
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busyId === cluster.id}
                  onClick={() => runDecision(cluster.id, 'reject')}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busyId === cluster.id || others.length === 0}
                  onClick={() => {
                    setMergeOpen(mergeOpen === cluster.id ? null : cluster.id)
                    setMergeTarget(others[0]?.id ?? '')
                  }}
                >
                  Merge
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={busyId === cluster.id}
                  onClick={() => {
                    setRenameOpen(renameOpen === cluster.id ? null : cluster.id)
                    setRenameValue(cluster.label)
                  }}
                >
                  Rename
                </button>
              </div>

              {mergeOpen === cluster.id && (
                <div className="chip-row">
                  <label className="server-note" htmlFor={`merge-${cluster.id}`}>Merge into</label>
                  <select
                    id={`merge-${cluster.id}`}
                    className="field-select"
                    style={{ maxWidth: 220 }}
                    value={mergeTarget}
                    onChange={(event) => setMergeTarget(event.target.value)}
                  >
                    {others.map((other) => (
                      <option key={other.id} value={other.id}>{other.label}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    disabled={!mergeTarget || busyId === cluster.id}
                    onClick={() => runDecision(cluster.id, 'merge', { mergeTarget })}
                  >
                    Confirm merge
                  </button>
                </div>
              )}

              {renameOpen === cluster.id && (
                <div className="chip-row">
                  <label className="server-note" htmlFor={`rename-${cluster.id}`}>New label</label>
                  <input
                    id={`rename-${cluster.id}`}
                    className="field-input"
                    style={{ maxWidth: 240 }}
                    value={renameValue}
                    maxLength={100}
                    onChange={(event) => setRenameValue(event.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    disabled={!renameValue.trim() || busyId === cluster.id}
                    onClick={() => runDecision(cluster.id, 'rename', { label: renameValue.trim() })}
                  >
                    Save label
                  </button>
                </div>
              )}
            </article>
          )
        })}
      </div>

      <div className="checkpoint-footer">
        <div className="chip-row">
          <span className="chip chip-success">{keptCount} kept</span>
          <span className="chip chip-danger">{rejectedCount} rejected</span>
          <span className="chip chip-warning">{pendingCount} pending</span>
        </div>
        <div className="chip-row">
          {!canContinue ? (
            <span className="server-note">Resolve every cluster to continue.</span>
          ) : (
            keptCount === 0 && (
              <span className="server-note">
                No clusters kept — continuing will evaluate your idea directly.
              </span>
            )
          )}
          <button
            type="button"
            className="btn btn-primary"
            data-testid="continue-clusters"
            disabled={!canContinue}
            onClick={onContinue}
          >
            Continue to assumptions
          </button>
        </div>
      </div>
    </section>
  )
}
