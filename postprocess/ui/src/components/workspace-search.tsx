import { memo, useEffect, useId, useMemo, useState, type CSSProperties, type ReactNode, type RefObject } from "react"
import { ArrowUp, ChevronDown, LoaderCircle, Pause, Play, X } from "lucide-react"
import { BorderBeam } from "border-beam"
import { AgentAnswer } from "@/components/agent-answer"
import { AgentActivityLog } from "@/components/agent-activity-log"
import type { AgentState } from "@/hooks/use-agent-search"
import type { Scene } from "@/lib/video"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { ProjectActivity, ProjectProgress } from "@/components/project-progress"
import { Button } from "@/components/ui/button"
import { LiveFaceStream } from "@/components/live-face-stream"
import { ApiRequestKpis } from "@/components/api-request-kpis"
import { LiveFrameStream, SceneCutLine, TranscriptionWave, UploadBytes, useStatusPreviewTick } from "@/components/processing-visuals"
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
  agent?: AgentState; onSend?: () => void; onDismissAgent?: () => void
  agentScenes?: Map<string, Scene>; onAgentScene?: (id: string) => void
}
interface Props extends WorkspaceSearchProps { projectPicker: ReactNode; activity?: WorkspaceActivity | null }

/** One persistent dock: project disclosure above, search or processing in the same capsule. */
export const WorkspaceSearch = memo(function WorkspaceSearch({ query, onQuery, searchRef, resultCount, totalCount, filtered, onReset, disabled,
  onPlayHost, onActionsHost, characterCount = 0, pending = false, controlsVisible = true, panelOpen = false, reducedMotion = false, beam = DEFAULT_BEAM, timelineVisible = false, onHideTimeline, navigation, projectPicker, activity,
    agent, onSend, onDismissAgent, agentScenes, onAgentScene }: Props) {
  const inputId = useId()
  const logId = useId()
  const thinking = !activity && agent?.phase === "thinking"
  const waitingForResponse = thinking && (!agent?.activity || agent.activity.phase === "waiting")
  const hasResponse = !activity && Boolean(agent && ["answer", "scenes", "error"].includes(agent.phase))
  const [focused, setFocused] = useState(false)
  const [streamPaused, setStreamPaused] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [announcement, setAnnouncement] = useState("")
  const events = agent?.events || []
  const toolCount = events.filter(event => event.phase === "tool").length
  const toolEvents = events.filter(event => event.phase === "tool" || event.phase === "tool_result")
  const activityLabel = agent?.activity?.label || "Waiting for response"
  useEffect(() => {
    if (agent?.phase === "idle") setActivityOpen(false)
  }, [agent?.phase])
  useEffect(() => {
    if (!thinking) return
    const start = performance.now()
    setElapsed(0)
    const timer = setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000)
    return () => clearInterval(timer)
  }, [thinking])
  useEffect(() => {
    const timer = setTimeout(() => setAnnouncement(thinking ? activityLabel : hasResponse ? agent?.phase === "error" ? agent.error || "Search failed" : agent?.phase === "scenes" ? `${resultCount} scenes found` : "Answer ready. Read the response above search." : ""), 300)
    return () => clearTimeout(timer)
  }, [thinking, activityLabel, hasResponse, agent?.phase, agent?.error, resultCount])
  useEffect(() => setStreamPaused(false), [activity?.videoId, activity?.phase, thinking])
  useEffect(() => { if (activity || disabled) setFocused(false) }, [activity, disabled])
  const reduced = useReducedMotion() || reducedMotion
  const failed = Boolean(activity && !activity.running && !activity.complete)
  const pulseActive = beam.enabled && !streamPaused && !failed && (thinking || Boolean(activity?.running) || (!activity && !disabled && focused))
  const visualStage = Boolean(activity?.running && ["scenes", "frames", "faces", "upload"].includes(activity.phase))
  const previewTick = useStatusPreviewTick(Boolean(activity?.preview && visualStage && !streamPaused && !reduced))
  const previewFaces = useMemo(() => Array.from({ length: 8 }, (_, index) => ({ character_id: `character_${String(previewTick + index + 1).padStart(3, "0")}`, reference_path: "" })), [previewTick])
  const faceBank = activity?.phase === "faces" && (Boolean(activity.videoId) || activity.preview) && !failed
  const transcribing = Boolean(activity?.running && activity.phase === "transcription")
  return <footer className="workspace-footer" data-processing={Boolean(activity)} aria-label="Search and playback controls">
    <div className="footer-navigation">{navigation}</div>
    <div className="search-center" data-agent-state={activity ? undefined : agent?.phase}>
      {projectPicker}
      <div className="search-beam" data-active={pulseActive && !waitingForResponse ? "" : undefined} data-agent-waiting={waitingForResponse} data-error={failed} data-processing={Boolean(activity)} data-motion={!reduced}
        style={{ "--pulse-strength": beam.strength, "--pulse-spread": `${beam.glowSize * 16}px`, "--pulse-duration": `${beam.duration}s` } as CSSProperties}>
        <BorderBeam className="agent-wait-beam" size="pulse-inner" active={waitingForResponse && beam.enabled && !streamPaused && !reduced}
          css={`[data-beam="{id}"].agent-wait-beam, [data-beam="{id}"].agent-wait-beam::before, [data-beam="{id}"].agent-wait-beam::after, [data-beam="{id}"].agent-wait-beam [data-beam-bloom] {
            border-radius: var(--search-radius);
          }
          [data-beam="{id}"].agent-wait-beam::before, [data-beam="{id}"].agent-wait-beam::after, [data-beam="{id}"].agent-wait-beam [data-beam-bloom] {
            clip-path: inset(0 round var(--search-radius));
          }`}>
        <div className="workspace-search" data-agent-response={hasResponse} data-error={failed} data-face-bank={faceBank} data-stage={activity?.phase} role={activity ? "group" : "search"} aria-label={activity ? "Project processing status" : "Search saved video context"} aria-busy={activity?.running || thinking || (!activity && pending)}>
          {hasResponse && agent && agentScenes && onAgentScene && onDismissAgent && <AgentAnswer state={agent} scenes={agentScenes} onScene={onAgentScene} onDismiss={onDismissAgent} />}
          {!thinking && events.length > 0 && <div id={logId} className="agent-activity-panel" hidden={!activityOpen}>
            <div className="agent-activity-heading">{agent?.preview ? "Preview activity" : "Search activity"}<span>{thinking ? `${elapsed}s` : "Finished"}</span></div>
            <AgentActivityLog events={events} active={thinking} />
          </div>}
          <form className="workspace-search-row" aria-label="Search video context" onSubmit={event => { event.preventDefault(); if (!activity && !disabled && !thinking && query.trim() && !agent?.preview) onSend?.() }}>
          <div className="search-play" ref={onPlayHost} hidden={Boolean(activity) || thinking || !controlsVisible} />
          {activity ? <>
            <ProjectActivity phase={activity.phase} active={activity.running} complete={activity.complete} paused={reduced || streamPaused} />
            <div className="project-progress-summary" role="status" aria-live="polite">
              <span className="project-progress-label" key={activity.label}>{activity.label}</span>
              {activity.running && activity.phase === "scenes" && <SceneCutLine count={(activity.sceneCount || 0) + (activity.preview ? previewTick : 0)} paused={streamPaused || reduced} preview={activity.preview} />}
              {activity.running && activity.phase === "upload" && <UploadBytes paused={streamPaused || reduced} />}
              {transcribing ? <div className="transcription-meta">
                {activity.count && <span>{activity.count}</span>}
                {activity.detail && <span>{activity.detail}</span>}
              </div> : <>
                {faceBank ? <span className="project-progress-quantity">{activity.characterCount == null ? "Finding faces" : `${activity.characterCount} characters`}</span> : activity.phase !== "frames" && activity.count && <span className="project-progress-quantity">{activity.count}</span>}
                {failed && activity.message ? <span className="project-progress-message" title={activity.message}>{activity.message}</span> : activity.detail && <span className="project-progress-count">{activity.detail}</span>}
              </>}
            </div>
            {transcribing && <TranscriptionWave paused={reduced} />}
            {activity.api && <ApiRequestKpis metrics={activity.api} />}
            {activity.running && activity.phase === "frames" && <LiveFrameStream key={`${activity.videoId}-${activity.preview}`} done={(activity.done || 0) + (activity.preview ? previewTick : 0)} videoId={activity.videoId || ""} preview={activity.preview} paused={streamPaused} />}
            {faceBank && <>
              <LiveFaceStream key={`${activity.videoId}-${activity.preview}`} faces={activity.preview ? previewFaces : activity.faces} videoId={activity.videoId!} paused={streamPaused} preview={activity.preview} />
            </>}
            {visualStage && <Button type="button" variant="ghost" size="icon-sm" className="face-stream-toggle" aria-label={faceBank ? streamPaused ? "Resume live face updates" : "Pause live face updates" : streamPaused ? "Resume status animation" : "Pause status animation"}
              onClick={() => setStreamPaused(value => !value)}>{streamPaused ? <Play /> : <Pause />}</Button>}
            {activity.preview && <span className="project-preview-label">Preview</span>}
            {!activity.running && <Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss processing status" onClick={activity.onDismiss}><X /></Button>}
            {!failed && <ProjectProgress progress={activity.progress} />}
          </> : <>
            {thinking && <ProjectActivity phase={agent?.activity?.phase === "tool" ? "search-tool" : "search"} paused={reduced || streamPaused} />}
            <label htmlFor={inputId} className="sr-only">Search video</label>
            <input ref={searchRef} id={inputId} name="question" className={thinking ? "agent-query-pending" : undefined} tabIndex={thinking ? -1 : undefined} type="search" value={query} disabled={disabled} readOnly={thinking} maxLength={2000} enterKeyHint="send" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onChange={event => onQuery(event.target.value)} placeholder={disabled ? "Detect scenes to start exploring" : "Search"} aria-label="Search video"
              onKeyDown={event => { if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault(); if (event.key === "Escape" && !thinking && (filtered || agent?.phase !== "idle")) { event.stopPropagation(); onReset() } }} />
            {!thinking && characterCount > 0 && <span className="search-character-filter">{characterCount} {characterCount === 1 ? "character" : "characters"}</span>}
            {thinking ? <div className="agent-running-activity">
              <div className="agent-activity-heading"><span>{agent?.preview ? "Preview activity" : "Search activity"} · {toolCount} {toolCount === 1 ? "tool call" : "tool calls"}</span><time>{elapsed}s</time></div>
              {toolEvents.length > 0 ? <AgentActivityLog events={toolEvents} active /> : <p className="agent-tools-empty">Preparing evidence tools…</p>}
            </div> : <>
              {pending && <LoaderCircle className="search-pending animate-spin" aria-hidden="true" />}
              {filtered && !pending && <span className="search-result-count">{resultCount} / {totalCount}</span>}
              {events.length > 0 && <button type="button" className="agent-history-toggle" aria-expanded={activityOpen} aria-controls={logId} onClick={() => setActivityOpen(open => !open)}>Activity{toolCount > 0 ? ` · ${toolCount}` : ""}</button>}
            </>}
            {!thinking && (filtered || hasResponse) && <Button type="button" variant="ghost" size="icon-sm" aria-label="Clear search and filters" onClick={onReset}><X /></Button>}
            {!thinking && (query.trim() && onSend ? <button type="submit" className="search-send" aria-label="Send agentic search" title="Ask about this video" disabled={disabled || agent?.preview}><ArrowUp aria-hidden="true" /></button>
              : timelineVisible && !panelOpen && onHideTimeline && <button type="button" className="search-hide-timeline" aria-label="Hide timeline" title="Hide timeline" onClick={onHideTimeline}><ChevronDown /></button>)}
          </>}
          </form>
        </div>
        </BorderBeam>
        <span className="sr-only" role="status" aria-atomic="true">{announcement}</span>
      </div>
    </div>
    <div className="footer-actions" ref={onActionsHost} hidden={!controlsVisible || panelOpen} />
  </footer>
})
