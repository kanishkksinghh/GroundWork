import { useState } from 'react'

interface CollapsibleTextProps {
  text: string
  limit?: number
  className?: string
}

export function CollapsibleText({ text, limit = 600, className }: CollapsibleTextProps) {
  const [expanded, setExpanded] = useState(false)
  const isLong = text.length > limit
  const shown = isLong && !expanded ? `${text.slice(0, limit)}…` : text
  return (
    <span className={className}>
      {shown}
      {isLong && (
        <>
          {' '}
          <button
            type="button"
            className="show-more-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
          >
            {expanded ? 'Show less' : 'Show more'}
          </button>
        </>
      )}
    </span>
  )
}
