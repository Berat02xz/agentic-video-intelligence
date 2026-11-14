import { memo, useMemo, type ReactNode } from "react"

interface Props { text: string; query?: string; onSearch: (word: string) => void }

/** Preserve readable text and phrase highlights while giving each word a search action. */
export const ContextWords = memo(function ContextWords({ text, query = "", onSearch }: Props) {
  const tokens = useMemo(() => {
    const needle = query.trim().toLowerCase(), lower = text.toLowerCase()
    const matches: [number, number][] = []
    if (needle) {
      let start = 0, index
      while ((index = lower.indexOf(needle, start)) !== -1) {
        matches.push([index, index + needle.length]); start = index + needle.length
      }
    }
    let offset = 0
    return text.split(/([\p{L}\p{N}]+(?:['’‐‑-][\p{L}\p{N}]+)*)/u).map((value, index) => {
      const start = offset
      offset += value.length
      const parts: ReactNode[] = []
      let cursor = 0
      for (const [first, last] of matches) {
        const left = Math.max(first, start) - start, right = Math.min(last, offset) - start
        if (right <= left) continue
        parts.push(value.slice(cursor, left), <mark className="search-highlight" key={first}>{value.slice(left, right)}</mark>)
        cursor = right
      }
      parts.push(value.slice(cursor))
      return { value, word: index % 2 === 1, parts }
    })
  }, [text, query])
  return <span className="context-words">{tokens.map((token, index) => token.word
    ? <button key={index} type="button" className="context-word" aria-label={`Search scenes for ${token.value}`} onClick={() => onSearch(token.value)}>{token.parts}</button>
    : <span key={index}>{token.parts}</span>)}</span>
})
