import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react'

export interface QuickReply {
  label: string
  onClick: () => void
  disabled?: boolean
}

interface ComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onAttach: (files: File[]) => void
  placeholder: string
  disabled?: boolean
  canAttach?: boolean
  quickReplies?: QuickReply[]
  busy?: boolean
  ideaMaxChars?: number | null
  showIdeaCounter?: boolean
}

export const ATTACHMENT_ACCEPT = '.pdf,.docx,.doc,.xlsx,.xls'

export function Composer({
  value,
  onChange,
  onSubmit,
  onAttach,
  placeholder,
  disabled = false,
  canAttach = false,
  quickReplies = [],
  busy = false,
  ideaMaxChars = null,
  showIdeaCounter = false,
}: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)

  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (!textarea) return
    textarea.style.height = 'auto'
    const maxHeight = Math.max(120, Math.floor(window.innerHeight * 0.4))
    const nextHeight = Math.max(40, Math.min(maxHeight, textarea.scrollHeight))
    textarea.style.height = `${nextHeight}px`
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden'
  }, [value])

  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return
    const viewport = window.visualViewport
    const update = () => {
      const offset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      document.documentElement.style.setProperty('--keyboard-offset', `${offset}px`)
    }
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    update()
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      document.documentElement.style.removeProperty('--keyboard-offset')
    }
  }, [])

  useEffect(() => {
    if (!busy) {
      textareaRef.current?.focus({ preventScroll: true })
    }
  }, [busy])

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (!disabled && value.trim()) {
        onSubmit()
        window.requestAnimationFrame(() => textareaRef.current?.focus())
      }
    }
  }

  const handleFileChange = (fileList: FileList | null) => {
    const files = fileList ? Array.from(fileList) : []
    if (files.length > 0) onAttach(files)
    if (fileRef.current) fileRef.current.value = ''
    window.requestAnimationFrame(() => textareaRef.current?.focus())
  }

  const showCounter =
    showIdeaCounter && ideaMaxChars !== null && value.length >= Math.ceil(ideaMaxChars * 0.8)
  const nearLimit =
    ideaMaxChars !== null && value.length >= Math.ceil(ideaMaxChars * 0.95)

  return (
    <div className="composer-shell">
      <div className="composer-inner">
        {quickReplies.length > 0 && (
          <div className="quick-replies" aria-label="Quick replies">
            {quickReplies.map((reply) => (
              <button
                key={reply.label}
                type="button"
                className="quick-chip"
                disabled={reply.disabled}
                onClick={() => {
                  reply.onClick()
                  window.requestAnimationFrame(() => textareaRef.current?.focus())
                }}
              >
                {reply.label}
              </button>
            ))}
          </div>
        )}
        <div className="composer">
          <input
            ref={fileRef}
            type="file"
            accept={ATTACHMENT_ACCEPT}
            multiple
            style={{ display: 'none' }}
            data-testid="file-input"
            onChange={(event) => handleFileChange(event.target.files)}
            tabIndex={-1}
          />
          <button
            type="button"
            className="composer-icon-btn"
            aria-label="Attach evidence file"
            title="Attach .pdf, .docx, .doc, .xlsx or .xls"
            disabled={disabled || !canAttach}
            onClick={() => fileRef.current?.click()}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M8.5 12.5l6.2-6.2a3 3 0 0 1 4.2 4.2l-7.6 7.6a4.5 4.5 0 0 1-6.4-6.4l7.1-7.1"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <textarea
            ref={textareaRef}
            className="composer-input"
            data-testid="composer-input"
            rows={1}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            aria-label="Message the Groundwork assistant"
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            className="composer-send"
            data-testid="composer-send"
            aria-label="Send message"
            title="Send message (Enter)"
            disabled={disabled || !value.trim()}
            onClick={() => {
              onSubmit()
              window.requestAnimationFrame(() => textareaRef.current?.focus())
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path
                d="M12 19V5m0 0l-5.5 5.5M12 5l5.5 5.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        </div>
        <div className="composer-meta">
          {showCounter && ideaMaxChars !== null && (
            <span
              className={`composer-counter${nearLimit || value.length > ideaMaxChars ? ' composer-counter-warning' : ''}`}
              data-testid="idea-counter"
              aria-live="polite"
            >
              {value.length.toLocaleString('en-US')} / {ideaMaxChars.toLocaleString('en-US')}
            </span>
          )}
          <p className="composer-hint">Enter sends · Shift+Enter adds a new line</p>
        </div>
      </div>
    </div>
  )
}
