import { memo, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { BorderBeam } from "border-beam"
import { LoaderCircle, X } from "lucide-react"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { ProjectActivity, ProjectProgress } from "@/components/project-progress"
import { Button } from "@/components/ui/button"
import { DEFAULT_BEAM, PROJECT_ACCENT_BEAM_CSS, type BeamSettings } from "@/lib/beam-settings"

export interface WorkspaceActivity {
  phase: string; label: string; count: string; detail: string; progress: number | null
  running: boolean; complete: boolean; preview: boolean; onDismiss: () => void
}
export interface WorkspaceSearchProps {
  query: string; onQuery: (value: string) => void; searchRef: RefObject<HTMLInputElement | null>
  resultCount: number; totalCount: number; filtered: boolean; onReset: () => void; disabled?: boolean
  onPlayHost: (node: HTMLDivElement | null) => void
  onTimeHost: (node: HTMLDivElement | null) => void
  onActionsHost: (node: HTMLDivElement | null) => void
  characterCount?: number; pending?: boolean; controlsVisible?: boolean; reducedMotion?: boolean
  beam?: BeamSettings
}
interface Props extends WorkspaceSearchProps { projectPicker: ReactNode; activity?: WorkspaceActivity | null }

/** One persistent dock: project disclosure above, search or processing in the same capsule. */
export const WorkspaceSearch = memo(function WorkspaceSearch({ query, onQuery, searchRef, resultCount, totalCount, filtered, onReset, disabled,
  onPlayHost, onTimeHost, onActionsHost, characterCount = 0, pending = false, controlsVisible = true, reducedMotion = false, beam = DEFAULT_BEAM, projectPicker, activity }: Props) {
  const [focused, setFocused] = useState(false)
  const reduced = useReducedMotion() || reducedMotion
  const beamActive = beam.enabled && !reduced && (beam.activation === "always" || Boolean(activity?.running) || (!disabled && (focused || Boolean(query) || pending)))
  const beamSize = activity?.running ? beam.processingSize : beam.size
  const projectAccent = beam.palette === "accent"
  return <footer className="workspace-footer" data-processing={Boolean(activity)} aria-label="Search and playback controls">
    <div className="footer-time" ref={onTimeHost} hidden={!controlsVisible} />
    <div className="search-center">
      {projectPicker}
      <BorderBeam className="search-beam" data-processing={Boolean(activity)} data-beam-size={beamSize} data-project-accent={projectAccent}
        size={beamSize} borderRadius={23} theme="dark" colorVariant={beam.palette === "accent" ? "mono" : beam.palette} staticColors={projectAccent || !beam.animatedColors}
        css={projectAccent ? PROJECT_ACCENT_BEAM_CSS : undefined}
        style={{ "--project-beam-brightness": beam.brightness, "--project-beam-saturation": beam.saturation } as CSSProperties}
        strength={beam.strength} brightness={beam.brightness} saturation={beam.saturation} glowSize={beam.glowSize}
        active={beamActive} duration={beam.duration}>
        <div className="workspace-search" role={activity ? "group" : "search"} aria-label={activity ? "Project processing status" : "Search saved video context"} aria-busy={activity?.running || (!activity && pending)}>
          <div className="search-play" ref={onPlayHost} hidden={Boolean(activity) || !controlsVisible} />
          {activity ? <>
            <ProjectActivity phase={activity.phase} active={activity.running} complete={activity.complete} paused={reduced} />
            <div className="project-progress-summary" role="status" aria-live="polite">
              <span className="project-progress-label" key={activity.label}>{activity.label}</span>
              {activity.count && <span className="project-progress-quantity">{activity.count}</span>}
              {activity.detail && <span className="project-progress-count">{activity.detail}</span>}
            </div>
            {activity.preview && <span className="project-preview-label">Preview</span>}
            {!activity.running && <Button variant="ghost" size="icon-sm" aria-label="Dismiss processing status" onClick={activity.onDismiss}><X /></Button>}
            <ProjectProgress progress={activity.progress} />
          </> : <>
            <input ref={searchRef} type="search" value={query} disabled={disabled} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onChange={event => onQuery(event.target.value)} placeholder={disabled ? "Detect scenes to start exploring" : "Search"} aria-label="Search video"
              onKeyDown={event => { if (event.key === "Escape" && filtered) { event.stopPropagation(); onReset() } }} />
            {characterCount > 0 && <span className="search-character-filter">{characterCount} {characterCount === 1 ? "character" : "characters"}</span>}
            <span className="sr-only" role="status">{pending ? "Searching scenes" : filtered ? `${resultCount} of ${totalCount} scenes` : ""}</span>
            {pending && <LoaderCircle className="search-pending animate-spin" aria-hidden="true" />}
            {filtered && <>{!pending && <span className="search-result-count">{resultCount} / {totalCount}</span>}<Button variant="ghost" size="icon-sm" aria-label="Clear search and filters" onClick={onReset}><X /></Button></>}
          </>}
        </div>
      </BorderBeam>
    </div>
    <div className="footer-actions" ref={onActionsHost} hidden={!controlsVisible} />
  </footer>
})
