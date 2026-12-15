import React from 'react'

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const tokens: React.ReactNode[] = []
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|~~[^~]+~~)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let index = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index))
    }
    const token = match[0]
    const key = `${keyPrefix}-inline-${index++}`
    if (token.startsWith('**')) {
      tokens.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`')) {
      tokens.push(<code key={key}>{token.slice(1, -1)}</code>)
    } else {
      tokens.push(<del key={key}>{token.slice(2, -2)}</del>)
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < text.length) tokens.push(text.slice(lastIndex))
  return tokens
}

export function MarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const elements: React.ReactNode[] = []
  let listItems: string[] = []
  let quoteLines: string[] = []

  const flushList = () => {
    if (listItems.length === 0) return
    const items = listItems
    listItems = []
    elements.push(
      <ul key={`ul-${elements.length}`}>
        {items.map((item, index) => (
          <li key={index}>{renderInline(item, `li-${elements.length}-${index}`)}</li>
        ))}
      </ul>,
    )
  }

  const flushQuote = () => {
    if (quoteLines.length === 0) return
    const quote = quoteLines.join('\n')
    quoteLines = []
    elements.push(
      <blockquote key={`quote-${elements.length}`}>{renderInline(quote, `quote-${elements.length}`)}</blockquote>,
    )
  }

  lines.forEach((rawLine, index) => {
    const line = rawLine.trimEnd()
    if (line.trim() === '') {
      flushList()
      flushQuote()
      return
    }
    if (/^---+$/.test(line.trim())) {
      flushList()
      flushQuote()
      elements.push(<hr key={`hr-${index}`} />)
      return
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line)
    if (heading) {
      flushList()
      flushQuote()
      const level = heading[1].length
      const content = renderInline(heading[2], `h-${index}`)
      if (level === 1) elements.push(<h1 key={`h-${index}`}>{content}</h1>)
      else if (level === 2) elements.push(<h2 key={`h-${index}`}>{content}</h2>)
      else elements.push(<h3 key={`h-${index}`}>{content}</h3>)
      return
    }
    if (line.startsWith('>')) {
      flushList()
      quoteLines.push(line.replace(/^>\s?/, ''))
      return
    }
    const listMatch = /^\s*-\s+(.*)$/.exec(line)
    if (listMatch) {
      flushQuote()
      listItems.push(listMatch[1])
      return
    }
    flushList()
    flushQuote()
    elements.push(<p key={`p-${index}`}>{renderInline(line, `p-${index}`)}</p>)
  })
  flushList()
  flushQuote()

  return <div className="brief-markdown">{elements}</div>
}
