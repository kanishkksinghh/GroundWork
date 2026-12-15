import type { ProgressEvent } from '../types'

interface WorkLogProps {
  progress: ProgressEvent[]
  mining?: boolean
}

export function WorkLog({ progress, mining = false }: WorkLogProps) {
  if (!mining && progress.length === 0) return null
  return (
    <section className="panel" aria-label="Mining work log">
      <div className="chip-row" style={{ justifyContent: 'space-between' }}>
        <h2>Work log</h2>
        {mining && <span className="chip chip-accent">Mining…</span>}
      </div>
      {mining && progress.length === 0 && (
        <div className="typing-row" style={{ marginTop: 12 }}>
          <div className="typing-indicator" role="status">
            <span className="sr-only">Waiting for work log</span>
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
          </div>
        </div>
      )}
      <ol className="worklog-list">
        {progress.map((event) => (
          <li key={event.id} className="worklog-item">
            <span className="worklog-stage">{event.stage}</span>
            <span>{event.message}</span>
            {event.dropped && event.dropped.length > 0 && (
              <ul className="dropped-list" aria-label="Dropped quotes">
                {event.dropped.map((drop, index) => (
                  <li key={`${event.id}-dropped-${index}`} className="dropped-item">
                    <strong>Dropped:</strong> “{drop.quote}” — {drop.reason}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
