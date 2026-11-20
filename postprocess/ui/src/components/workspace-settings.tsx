import { ChevronDown, RotateCcw } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import type { ProcessingStatus } from "@/lib/video"
import { DEFAULT_BEAM, type BeamSettings } from "@/lib/beam-settings"
import { WorkspaceBeamSettings } from "./workspace-beam-settings"
import type { AgentState } from "@/hooks/use-agent-search"
import { AgentRequestHistory } from "@/components/agent-request-history"

export type ServiceTier = "standard" | "flex"

export type StatusPreview = "live" | "idle" | "upload" | "scenes" | "frames" | "transcription" | "faces" | "analysis" | "ready" | "failed"
export interface WorkspaceDebug {
  status: StatusPreview; progress: number; position: "auto" | "center" | "top"; color: string; reducedMotion: boolean
  beam: BeamSettings; hideTimeline: boolean; blurVideo: boolean | null; showRawJson: boolean
  agent: "live" | "thinking" | "waiting" | "tool" | "scenes" | "answer" | "error"
}
export const DEFAULT_DEBUG: WorkspaceDebug = { status: "live", progress: .42, position: "auto", color: "", reducedMotion: false, beam: DEFAULT_BEAM, hideTimeline: false, blurVideo: null, showRawJson: false, agent: "live" }

export function previewProcessing(debug: WorkspaceDebug): ProcessingStatus | null | undefined {
  if (debug.status === "live") return undefined
  if (debug.status === "idle") return null
  const progress = debug.status === "ready" ? 1 : debug.progress
  const labels: Record<string, string> = { upload: "Uploading video", scenes: "Detecting scenes", frames: "Extracting frames", transcription: "Transcribing audio", faces: "Building face bank", analysis: "Analyzing scenes", ready: "Scenes ready", failed: "Processing paused" }
  return { status: debug.status === "ready" ? "waiting" : debug.status === "failed" ? "failed" : "running",
    phase: debug.status === "ready" ? "scenes" : debug.status, label: labels[debug.status], progress,
    scene_count: Math.round(progress * 2400), transcript_count: Math.round(progress * 320),
    character_count: debug.status === "faces" ? Math.round(progress * 66) : undefined,
    done: Math.round(progress * 100), total: 100,
    ...(debug.status === "analysis" ? { requests_sent: Math.min(100, Math.round(progress * 100) + 1), responses_received: Math.round(progress * 100), estimated_cost_usd: Math.round(progress * 100) * .000205 } : {}),
    message: debug.status === "failed" ? "Processing stopped. Resume from the project picker." : undefined }
}

interface Props {
  tier?: ServiceTier
  onTier?: (tier: ServiceTier) => void
  status?: StatusPreview
  onStatus?: (status: StatusPreview) => void
  progress?: number
  onProgress?: (progress: number) => void
  debug?: WorkspaceDebug
  onChange?: (value: WorkspaceDebug) => void
  onReset?: () => void
  accent?: { color: string; samples: number; status: string; recompute: () => void }
  frames?: number
  loading?: boolean
  job?: ProcessingStatus | null
  onPlaybackHost?: (node: HTMLDivElement | null) => void
  preparing?: boolean
  agentState?: AgentState
  videoId?: string
  whiteMode?: boolean
  onWhiteModeChange?: (enabled: boolean) => void
}

export function WorkspaceSettings({
  tier = "standard", onTier, status, onStatus, progress, onProgress,
  debug = DEFAULT_DEBUG, onChange, onReset, accent, frames = 0, loading = false, job,
  onPlaybackHost, preparing = false, agentState, videoId, whiteMode = false, onWhiteModeChange,
}: Props) {
  const effectiveStatus = status ?? debug.status
  const effectiveProgress = progress ?? debug.progress
  const update = (patch: Partial<WorkspaceDebug>) => onChange?.({ ...debug, ...patch })
  const setStatusPreview = (next: StatusPreview) => {
    onStatus?.(next)
    if (onChange) update({ status: next })
  }
  const setProgressPreview = (next: number) => {
    onProgress?.(next)
    if (onChange) update({ progress: next })
  }
  const beamChanged = Object.entries(DEFAULT_BEAM).some(([key, value]) => debug.beam[key as keyof BeamSettings] !== value)
  const previewing = debug.agent !== "live" || effectiveStatus !== "live" || debug.position !== "auto" || Boolean(debug.color) || debug.reducedMotion || beamChanged || debug.hideTimeline || debug.blurVideo !== null || debug.showRawJson
  return <section className="workspace-settings" aria-label={onChange ? "Workspace settings" : "Admin tools"}>
    <header className="settings-heading"><h1>Admin tools</h1>{onReset && <button className="settings-reset" onClick={onReset} disabled={!previewing} aria-label="Reset previews" title="Reset previews"><RotateCcw size={14} /></button>}</header>
    {onTier && <fieldset className="admin-group" aria-describedby="api-tier-hint">
      <legend>API processing</legend>
      <div className="tier-switch">
        <span className="tier-switch-thumb" data-tier={tier} aria-hidden="true" />
        <label className="tier-switch-option">
          <input type="radio" name="api-tier" value="standard" checked={tier === "standard"} onChange={() => onTier("standard")} />
          Standard
        </label>
        <label className="tier-switch-option">
          <input type="radio" name="api-tier" value="flex" checked={tier === "flex"} onChange={() => onTier("flex")} />
          <span>Flex</span>
          <span className="tier-off">50% off</span>
        </label>
      </div>
      <p className="admin-hint" id="api-tier-hint">Flex is half the Standard price. Responses are slower and may retry if capacity is unavailable.</p>
    </fieldset>}
    {onChange && <div className="settings-basics">
      {onWhiteModeChange && <label className="settings-row">White mode<Switch aria-label="White mode" checked={whiteMode} onCheckedChange={onWhiteModeChange} /></label>}
      {onPlaybackHost && <div className="settings-row"><span>Playback</span><div ref={onPlaybackHost} /></div>}
      <label className="settings-row">Blur video<Switch aria-label="Blur video" checked={debug.blurVideo ?? preparing} onCheckedChange={blurVideo => update({ blurVideo })} /></label>
      <label className="settings-row">Hide timeline<Switch aria-label="Hide timeline" checked={debug.hideTimeline} onCheckedChange={hideTimeline => update({ hideTimeline })} /></label>
      <label className="settings-row">Reduce motion<Switch aria-label="Reduce preview motion" checked={debug.reducedMotion} onCheckedChange={reducedMotion => update({ reducedMotion })} /></label>
      <label className="settings-row">Raw scene JSON<Switch aria-label="Show raw scene JSON" checked={debug.showRawJson} onCheckedChange={showRawJson => update({ showRawJson })} /></label>
    </div>}
    <details className="settings-disclosure" open={!onChange}><summary>Status preview<ChevronDown aria-hidden="true" /></summary><div className="settings-disclosure-content">
      <label className="settings-row">State<select aria-label="Status preview" value={effectiveStatus} onChange={event => setStatusPreview(event.target.value as StatusPreview)}>
        {[["live", "Live"], ["idle", "Search"], ["upload", "Uploading"], ["scenes", "Scenes"], ["frames", "Frames"], ["transcription", "Transcription"], ["faces", "Face bank"], ["analysis", "Analysis"], ["ready", "Ready"], ["failed", "Error"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {!["live", "idle", "ready", "failed"].includes(effectiveStatus) && <label className="settings-progress">Progress <output>{Math.round(effectiveProgress * 100)}%</output><input aria-label="Preview progress" type="range" min="0" max="100" value={Math.round(effectiveProgress * 100)} onChange={event => setProgressPreview(Number(event.target.value) / 100)} /></label>}
      {onChange && <label className="settings-row">Position<select aria-label="Status position" value={debug.position} onChange={event => update({ position: event.target.value as WorkspaceDebug["position"] })}><option value="auto">Auto</option><option value="center">Center</option><option value="top">Docked</option></select></label>}
    </div></details>
    {onChange && <>
      <details className="settings-disclosure"><summary>Agentic search<ChevronDown aria-hidden="true" /></summary><div className="settings-disclosure-content">
        <label className="settings-row">State<select aria-label="Agentic search preview" value={debug.agent} onChange={event => update({ agent: event.target.value as WorkspaceDebug["agent"], status: "live" })}>
          {[["live", "Live"], ["thinking", "Preparing search"], ["waiting", "Waiting for response"], ["tool", "Using a tool"], ["scenes", "Scene results"], ["answer", "Text answer"], ["error", "Error"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <p className="settings-agent-note">Previews use saved scenes and make no API requests.</p>
        <dl className="settings-diagnostics"><div><dt>Live state</dt><dd>{agentState?.phase || "idle"}</dd></div>
          {agentState?.activity && <div><dt>Activity</dt><dd>{agentState.activity.label}</dd></div>}
          <div><dt>Model</dt><dd>{agentState?.result?.diagnostics?.model || "gpt-6-luna"}</dd></div><div><dt>Reasoning</dt><dd>none</dd></div></dl>
        {videoId && <AgentRequestHistory videoId={videoId} compact refreshKey={`${agentState?.phase}:${agentState?.result?.diagnostics?.request_id || ""}`} />}
      </div></details>
      {accent && <details className="settings-disclosure"><summary>Accent color<ChevronDown aria-hidden="true" /></summary><div className="settings-disclosure-content">
        <label className="settings-row">Color<input aria-label="Temporary accent color" type="color" value={debug.color || accent.color} onChange={event => update({ color: event.target.value })} /></label>
        <div className="settings-inline-actions"><button className="settings-text-button" disabled={loading || !frames || accent.status === "Sampling 20 frames"} onClick={accent.recompute}>Resample</button>
          {debug.color && <button className="settings-text-button" onClick={() => update({ color: "" })}>Use project color</button>}</div>
      </div></details>}
      <WorkspaceBeamSettings beam={debug.beam} onChange={beam => update({ beam })} changed={beamChanged}
        processingPreview={!["live", "idle", "ready", "failed"].includes(effectiveStatus)} onPreview={processing => setStatusPreview(processing ? "frames" : "idle")} />
      <details className="settings-disclosure"><summary>Project status<ChevronDown aria-hidden="true" /></summary><dl className="settings-diagnostics">
        <div><dt>Frames</dt><dd>{frames.toLocaleString()}</dd></div><div><dt>Processing</dt><dd>{job?.label || "Idle"}</dd></div><div><dt>Connection</dt><dd>{job?.connection_lost ? "Reconnecting" : "Connected"}</dd></div>
      </dl></details>
    </>}
  </section>
}
