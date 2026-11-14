import { memo, useMemo, type ReactNode } from "react"

interface Props { text: string; query?: string; onSearch: (word: string) => void }
interface Token { value: string; word: boolean; start: number; end: number }

const ContextToken = memo(function ContextToken({ token, highlights, onSearch }: { token: Token; highlights: string; onSearch: Props["onSearch"] }) {
  const parts: ReactNode[] = []
  let cursor = 0
  if (highlights) for (const range of highlights.split(",")) {
    const [start, end] = range.split(":").map(Number)
    parts.push(token.value.slice(cursor, start), <mark className="search-highlight" key={start}>{token.value.slice(start, end)}</mark>)
    cursor = end
  }
  parts.push(token.value.slice(cursor))
  return token.word ? <button type="button" className="context-word" aria-label={`Search scenes for ${token.value}`} onClick={() => onSearch(token.value)}>{parts}</button> : <>{parts}</>
})

/** Tokenize once per scene. Search updates only touch words whose highlights changed. */
export const ContextWords = memo(function ContextWords({ text, query = "", onSearch }: Props) {
  const tokens = useMemo(() => {
    let offset = 0
    return text.split(/([\p{L}\p{N}]+(?:['\u2019\u2010\u2011-][\p{L}\p{N}]+)*)/u).map((value, index) => {
      const start = offset; offset += value.length
      return { value, word: index % 2 === 1, start, end: offset }
    })
  }, [text])
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase(), lower = text.toLowerCase(), result: [number, number][] = []
    if (needle) {
      let start = 0, index
      while ((index = lower.indexOf(needle, start)) !== -1) { result.push([index, index + needle.length]); start = index + needle.length }
    }
    return result
  }, [text, query])
  let match = 0
  return <span className="context-words">{tokens.map((token, index) => {
    while (match < matches.length && matches[match][1] <= token.start) match++
    const ranges: string[] = []
    for (let next = match; next < matches.length && matches[next][0] < token.end; next++) {
      ranges.push(`${Math.max(matches[next][0], token.start) - token.start}:${Math.min(matches[next][1], token.end) - token.start}`)
    }
    return <ContextToken key={index} token={token} highlights={ranges.join(",")} onSearch={onSearch} />
  })}</span>
})
