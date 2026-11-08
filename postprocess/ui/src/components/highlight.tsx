/** Literal, case-insensitive highlighting. User input never becomes HTML or a regex. */
export function Highlight({ text, query = "" }: { text: string; query?: string }) {
  const needle = query.trim().toLowerCase()
  if (!needle) return <>{text}</>
  const lower = text.toLowerCase(), parts = []
  let offset = 0, index
  while ((index = lower.indexOf(needle, offset)) !== -1) {
    parts.push(text.slice(offset, index), <mark className="search-highlight" key={index}>{text.slice(index, index + needle.length)}</mark>)
    offset = index + needle.length
  }
  parts.push(text.slice(offset))
  return <>{parts}</>
}
