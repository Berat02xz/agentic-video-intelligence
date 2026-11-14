import { memo, useEffect, useMemo, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { ChevronDown, LoaderCircle, Pause, Play, X } from "lucide-react"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { ProjectActivity, ProjectProgress } from "@/components/project-progress"
import { Button } from "@/components/ui/button"
import { LiveFaceStream } from "@/components/live-face-stream"
import { ApiRequestKpis } from "@/components/api-request-kpis"
import { LiveFrameStream, SceneBeat, UploadBytes, useStatusPreviewTick } from "@/components/processing-visuals"
import type { ApiRequestStats, FacePreview } from "@/lib/video"
import { DEFAULT_BEAM, type BeamSettings } from "@/lib/beam-settings"

export interface WorkspaceActivity {
  phase: string; label: string; count: string; detail: string; progress: number | null
  videoId?: string; faces?: FacePreview[]; characterCount?: number
  running: boolean; complete: boolean; preview: boolean; onDismiss: () => void
  message?: string
  api?: ApiRequestStats
  done?: number; sceneCount?: number
}
export interface WorkspaceSearchProps {
  query: string; onQuery: (value: string) => void; searchRef: RefObject<HTMLInputElement | null>
  resultCount: number; totalCount: number; filtered: boolean; onReset: () => void; disabled?: boolean
  onPlayHost: (node: HTMLDivElement | null) => void
  onActionsHost: (node: HTMLDivElement | null) => void
  characterCount?: number; pending?: boolean; controlsVisible?: boolean; panelOpen?: boolean; reducedMotion?: boolean
  beam?: BeamSettings
  timelineVisible?: boolean; onHideTimeline?: () => void
  navigation?: ReactNode
}
interface Props extends WorkspaceSearchProps { projectPicker: ReactNode; activity?: WorkspaceActivity | null }

/** One persistent dock: project disclosure above, search or processing in the same capsule. */
export const WorkspaceSearch = memo(function WorkspaceSearch({ query, onQuery, searchRef, resultCount, totalCount, filtered, onReset, disabled,
  onPlayHost, onActionsHost, characterCount = 0, pending = false, controlsVisible = true, panelOpen = false, reducedMotion = false, beam = DEFAULT_BEAM, timelineVisible = false, onHideTimeline, navigation, projectPicker, activity }: Props) {
  const [focused, setFocused] = useState(false)
  const [streamPaused, setStreamPaused] = useState(false)
  useEffect(() => setStreamPaused(false), [activity?.videoId, activity?.phase])
  useEffect(() => { if (activity || disabled) setFocused(false) }, [activity, disabled])
  const reduced = useReducedMotion() || reducedMotion
  const failed = Boolean(activity && !activity.running && !activity.complete)
  const pulseActive = beam.enabled && !streamPaused && !failed && (Boolean(activity?.running) || (!activity && !disabled && focused))
  const visualStage = Boolean(activity?.running && ["scenes", "frames", "faces", "upload"].includes(activity.phase))
  const previewTick = useStatusPreviewTick(Boolean(activity?.preview && visualStage && !streamPaused && !reduced))
  const previewFaces = useMemo(() => Array.from({ length: 8 }, (_, index) => ({ character_id: `character_${String(previewTick + index + 1).padStart(3, "0")}`, reference_path: "" })), [previewTick])
  const faceBank = activity?.phase === "faces" && (Boolean(activity.videoId) || activity.preview) && !failed
  return <footer className="workspace-footer" data-processing={Boolean(activity)} aria-label="Search and playback controls">
    <div className="footer-navigation">{navigation}</div>
    <div className="search-center">
      {projectPicker}
      <div className="search-beam" data-active={pulseActive ? "" : undefined} data-error={failed} data-processing={Boolean(activity)} data-motion={!reduced}
        style={{ "--pulse-strength": beam.strength, "--pulse-spread": `${beam.glowSize * 16}px`, "--pulse-duration": `${beam.duration}s` } as CSSProperties}>
        <div className="workspace-search" data-error={failed} data-face-bank={faceBank} data-stage={activity?.phase} role={activity ? "group" : "search"} aria-label={activity ? "Project processing status" : "Search saved video context"} aria-busy={activity?.running || (!activity && pending)}>
          <div className="search-play" ref={onPlayHost} hidden={Boolean(activity) || !controlsVisible} />
          {activity ? <>
            <ProjectActivity phase={activity.phase} active={activity.running} complete={activity.complete} paused={reduced || streamPaused} />
            <div className="project-progress-summary" role="status" aria-live="polite">
              <span className="project-progress-label" key={activity.label}>{activity.label}</span>
              {activity.running && activity.phase === "scenes" && <SceneBeat count={(activity.sceneCount || 0) + (activity.preview ? previewTick : 0)} paused={streamPaused || reduced} preview={activity.preview} />}
              {activity.running && activity.phase === "upload" && <UploadBytes paused={streamPaused || reduced} />}
              {faceBank ? <span className="project-progress-quantity">{activity.characterCount == null ? "Finding faces" : `${activity.characterCount} characters`}</span> : activity.phase !== "frames" && activity.count && <span className="project-progress-quantity">{activity.count}</span>}
              {failed && activity.message ? <span className="project-progress-message" title={activity.message}>{activity.message}</span> : activity.detail && <span className="project-progress-count">{activity.detail}</span>}
            </div>
            {activity.api && <ApiRequestKpis metrics={activity.api} />}
            {activity.running && activity.phase === "frames" && <LiveFrameStream key={`${activity.videoId}-${activity.preview}`} done={(activity.done || 0) + (activity.preview ? previewTick : 0)} videoId={activity.videoId || ""} preview={activity.preview} paused={streamPaused} />}
            {faceBank && <>
              <LiveFaceStream key={`${activity.videoId}-${activity.preview}`} faces={activity.preview ? previewFaces : activity.faces} videoId={activity.videoId!} paused={streamPaused} preview={activity.preview} />
            </>}
            {visualStage && <Button variant="ghost" size="icon-sm" className="face-stream-toggle" aria-label={faceBank ? streamPaused ? "Resume live face updates" : "Pause live face updates" : streamPaused ? "Resume status animation" : "Pause status animation"}
              onClick={() => setStreamPaused(value => !value)}>{streamPaused ? <Play /> : <Pause />}</Button>}
            {activity.preview && <span className="project-preview-label">Preview</span>}
            {!activity.running && <Button variant="ghost" size="icon-sm" aria-label="Dismiss processing status" onClick={activity.onDismiss}><X /></Button>}
            {!failed && <ProjectProgress progress={activity.progress} />}
          </> : <>
            <input ref={searchRef} type="search" value={query} disabled={disabled} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onChange={event => onQuery(event.target.value)} placeholder={disabled ? "Detect scenes to start exploring" : "Search"} aria-label="Search video"
              onKeyDown={event => { if (event.key === "Escape" && filtered) { event.stopPropagation(); onReset() } }} />
            {characterCount > 0 && <span className="search-character-filter">{characterCount} {characterCount === 1 ? "character" : "characters"}</span>}
            <span className="sr-only" role="status">{pending ? "Searching scenes" : filtered ? `${resultCount} of ${totalCount} scenes` : ""}</span>
            {pending && <LoaderCircle className="search-pending animate-spin" aria-hidden="true" />}
            {filtered && <>{!pending && <span className="search-result-count">{resultCount} / {totalCount}</span>}<Button variant="ghost" size="icon-sm" aria-label="Clear search and filters" onClick={onReset}><X /></Button></>}
            {timelineVisible && !panelOpen && onHideTimeline && <button type="button" className="search-hide-timeline" aria-label="Hide timeline" title="Hide timeline" onClick={onHideTimeline}><ChevronDown /></button>}
          </>}
        </div>
      </div>
    </div>
    <div className="footer-actions" ref={onActionsHost} hidden={!controlsVisible || panelOpen} />
  </footer>
})
