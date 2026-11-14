import type { RefObject } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"

interface Props {
  query: string; onQuery: (value: string) => void; searchRef: RefObject<HTMLInputElement | null>
  resultCount: number; totalCount: number; filtered: boolean; onReset: () => void; disabled?: boolean
  onPlayHost: (node: HTMLDivElement | null) => void
  onTimeHost: (node: HTMLDivElement | null) => void
  onActionsHost: (node: HTMLDivElement | null) => void
  characterCount?: number
}
export function WorkspaceSearch({ query, onQuery, searchRef, resultCount, totalCount, filtered, onReset, disabled, onPlayHost, onTimeHost, onActionsHost, characterCount = 0 }: Props) {
  return <footer className="workspace-footer">
    <div className="footer-time" ref={onTimeHost} />
    <div className="workspace-search" role="search" aria-label="Search saved video context">
      <div className="search-play" ref={onPlayHost} /><input ref={searchRef} type="search" value={query} disabled={disabled} onChange={event => onQuery(event.target.value)} placeholder={disabled ? "Scene search available after analysis" : "Search anything in your video…"} aria-label="Search video"
        onKeyDown={event => { if (event.key === "Escape" && filtered) { event.stopPropagation(); onReset() } }} />
      {characterCount > 0 && <span className="search-character-filter">{characterCount} {characterCount === 1 ? "character" : "characters"}</span>}
      {filtered ? <><span className="search-result-count" aria-live="polite">{resultCount} / {totalCount}</span><Button variant="ghost" size="icon-sm" aria-label="Clear search and filters" onClick={onReset}><X /></Button></> : <kbd aria-hidden="true">/</kbd>}
    </div>
    <div className="footer-actions" ref={onActionsHost} />
  </footer>
}
