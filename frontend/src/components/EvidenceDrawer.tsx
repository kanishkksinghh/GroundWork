import { useEffect, useMemo, useRef } from 'react'

import type { EvidenceItem } from '../types'

export interface DrawerTarget {
  sourceId?: string
  chunkId?: string
  quote?: string
  charStart?: number
  charEnd?: number
}

interface EvidenceDrawerProps {
  evidence: EvidenceItem[]
  target: DrawerTarget
  onClose: () => void
}

function highlightedChunk(
  text: string,
  isTarget: boolean,
  target: DrawerTarget,
): React.ReactNode {
  if (!isTarget) return text
  let start = -1
  let end = -1
  if (target.quote) {
    const normalizedQuote = target.quote.trim()
    const index = text.indexOf(normalizedQuote)
    if (index >= 0) {
      start = index
      end = index + normalizedQuote.length
    }
  }
  if (
    start < 0 &&
    typeof target.charStart === 'number' &&
    typeof target.charEnd === 'number' &&
    target.charStart >= 0 &&
    target.charEnd <= text.length &&
    target.charEnd > target.charStart
  ) {
    start = target.charStart
    end = target.charEnd
  }
  if (start < 0 || end <= start) return text
  return (
    <>
      {text.slice(0, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end)}
    </>
  )
}

export function EvidenceDrawer({ evidence, target, onClose }: EvidenceDrawerProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const closeRef = useRef<HTMLButtonElement | null>(null)

  const { item, chunkId } = useMemo(() => {
    let foundItem: EvidenceItem | undefined
    if (target.sourceId) {
      foundItem = evidence.find((entry) => entry.source.id === target.sourceId)
    }
    if (!foundItem && target.chunkId) {
      foundItem = evidence.find((entry) =>
        entry.chunks.some((chunk) => chunk.id === target.chunkId),
      )
    }
    if (!foundItem) foundItem = evidence[0]
    let resolvedChunkId = target.chunkId
    if (!resolvedChunkId && foundItem && target.sourceId) {
      resolvedChunkId = foundItem.chunks[0]?.id
    }
    if (!resolvedChunkId && foundItem) resolvedChunkId = foundItem.chunks[0]?.id
    return { item: foundItem, chunkId: resolvedChunkId }
  }, [evidence, target])

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab' || !dialogRef.current) return
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
      )
      if (focusable.length === 0) return
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      previous?.focus?.()
    }
  }, [onClose])

  if (!item) return null
  const meta = item.meta ?? {}
  const currentIndex = item.chunks.findIndex((chunk) => chunk.id === chunkId)

  return (
    <div className="drawer-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <div
        className="evidence-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="evidence-drawer-title"
        ref={dialogRef}
      >
        <div className="drawer-head">
          <div>
            <span className="eyebrow">Evidence source</span>
            <h2 id="evidence-drawer-title" style={{ marginTop: 4 }}>{item.source.title}</h2>
            <div className="chip-row" style={{ marginTop: 8 }}>
              <span className="chip chip-neutral">{item.source.kind}</span>
              {typeof meta.char_count === 'number' && (
                <span className="chip chip-neutral">{meta.char_count.toLocaleString()} chars</span>
              )}
              {typeof meta.pii_masked === 'number' && meta.pii_masked > 0 && (
                <span className="chip chip-warning">{meta.pii_masked} PII masked</span>
              )}
              {meta.injection_warning && <span className="chip chip-warning">Injection-like text flagged</span>}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-small"
            onClick={onClose}
            ref={closeRef}
            aria-label="Close evidence drawer"
          >
            Close
          </button>
        </div>

        <div className="drawer-body">
          {item.source.url && (
            <p className="server-note">
              Source link:{' '}
              <a href={item.source.url} target="_blank" rel="noreferrer">
                {item.source.url}
              </a>
            </p>
          )}
          {item.chunks.length === 0 && <p className="muted">No text chunks in this source.</p>}
          {item.chunks.map((chunk, index) => (
            <div className="drawer-chunk" key={chunk.id}>
              <div className="eyebrow" style={{ marginBottom: 6 }}>
                Chunk {index + 1} of {item.chunks.length}
                {chunk.id === chunkId ? ' · selected quote location' : ''}
              </div>
              {highlightedChunk(chunk.text, chunk.id === chunkId, target)}
            </div>
          ))}
          {currentIndex >= 0 && (
            <p className="server-note">
              Chunk position: {currentIndex + 1} / {item.chunks.length} · characters {item.chunks[currentIndex].char_start}–{item.chunks[currentIndex].char_end}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
