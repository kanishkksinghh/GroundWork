import { useState } from 'react'

import type { RunState } from '../types'
import { MarkdownView } from './MarkdownView'

interface BriefCardProps {
  runState: RunState
}

export function BriefCard({ runState }: BriefCardProps) {
  const [tab, setTab] = useState<'brief' | 'decisions'>('brief')
  const [copied, setCopied] = useState(false)
  const brief = runState.pipeline.brief
  if (!brief) return null

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(brief.markdown)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  const download = () => {
    const blob = new Blob([brief.markdown], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `groundwork-brief-${runState.run.id.slice(0, 8)}.md`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="panel" data-testid="brief-card" aria-label="Validation brief">
      <div className="brief-toolbar">
        <div>
          <span className="eyebrow">Validation brief</span>
          <h2 style={{ marginTop: 4 }}>Evidence-backed brief</h2>
        </div>
        <div className="chip-row">
          <button type="button" className="btn btn-small" onClick={copy}>
            {copied ? 'Copied' : 'Copy markdown'}
          </button>
          <button type="button" className="btn btn-small" onClick={download}>
            Download .md
          </button>
          <button type="button" className="btn btn-small" onClick={() => window.print()}>
            Print / PDF
          </button>
        </div>
      </div>

      <div className="tab-row" role="tablist" aria-label="Brief views" style={{ marginBottom: 12 }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'brief'}
          className="tab-button"
          onClick={() => setTab('brief')}
        >
          Brief
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'decisions'}
          className="tab-button"
          onClick={() => setTab('decisions')}
        >
          Decision log ({runState.decisions.length})
        </button>
      </div>

      {tab === 'brief' ? (
        <div role="tabpanel">
          <MarkdownView markdown={brief.markdown} />
        </div>
      ) : (
        <div role="tabpanel">
          {runState.decisions.length === 0 ? (
            <p className="muted">No decisions recorded yet.</p>
          ) : (
            <ul className="decision-log">
              {runState.decisions.map((entry) => (
                <li key={entry.id}>
                  <div className="chip-row">
                    <span className="chip chip-neutral">Checkpoint {entry.checkpoint}</span>
                    <span className="chip chip-accent">{entry.action}</span>
                    <span className="server-note">{entry.target_id}</span>
                  </div>
                  <p style={{ marginTop: 6 }}>
                    {entry.reason || 'No reason recorded.'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  )
}
