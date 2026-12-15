import { useEffect, useMemo, useRef, useState } from 'react'

import type { UsageRecord } from '../types'

interface HeaderProps {
  usage: UsageRecord[]
}

export function Header({ usage }: HeaderProps) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const grouped = useMemo(() => {
    const map = new Map<string, { provider: string; model: string; calls: number; tokens: number }>()
    for (const record of usage) {
      const key = `${record.provider}::${record.model}`
      const existing = map.get(key)
      const tokens = record.prompt_tokens + record.completion_tokens
      if (existing) {
        existing.calls += 1
        existing.tokens += tokens
      } else {
        map.set(key, {
          provider: record.provider,
          model: record.model,
          calls: 1,
          tokens,
        })
      }
    }
    return Array.from(map.values())
  }, [usage])

  return (
    <header className="site-header">
      <div className="site-header-inner">
        <a href="/" className="wordmark" aria-label="Groundwork home">
          GROUNDWORK
        </a>
        <div className="header-actions">
          <div className="ai-popover-wrap" ref={wrapRef}>
            <button
              type="button"
              className="header-button"
              aria-expanded={open}
              aria-controls="ai-used-popover"
              onClick={() => setOpen((current) => !current)}
            >
              AI used
            </button>
            {open && (
              <div id="ai-used-popover" className="ai-popover" role="dialog" aria-label="AI usage">
                <h2>AI used in this run</h2>
                <p>
                  Free-tier or open-weight models only. Sample mode and this chat run without paid
                  dependencies; the intake conversation is scripted and makes no model calls.
                </p>
                {grouped.length === 0 ? (
                  <p>No model calls recorded yet for this run.</p>
                ) : (
                  <ul className="ai-usage-list">
                    {grouped.map((item) => (
                      <li key={`${item.provider}-${item.model}`}>
                        <strong>{item.provider}</strong> · {item.model}
                        <br />
                        {item.calls} call{item.calls === 1 ? '' : 's'} · ~{item.tokens.toLocaleString()} tokens
                      </li>
                    ))}
                  </ul>
                )}
                <p style={{ marginTop: 8 }}>
                  <a href="#ai-disclosure">AI disclosure</a>
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  )
}
