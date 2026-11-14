import { RotateCcw } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import type { ProcessingStatus } from "@/lib/video"
import { DEFAULT_BEAM, type BeamSettings } from "@/lib/beam-settings"
import { WorkspaceBeamSettings } from "./workspace-beam-settings"

export type StatusPreview = "live" | "idle" | "upload" | "scenes" | "frames" | "transcription" | "faces" | "analysis" | "ready" | "failed"
export interface WorkspaceDebug {
  status: StatusPreview; progress: number; position: "auto" | "center" | "top"; color: string; reducedMotion: boolean
  beam: BeamSettings; hideTimeline: boolean; blurVideo: boolean | null
}
export const DEFAULT_DEBUG: WorkspaceDebug = { status: "live", progress: .42, position: "auto", color: "", reducedMotion: false, beam: DEFAULT_BEAM, hideTimeline: false, blurVideo: null }

export function previewProcessing(debug: WorkspaceDebug): ProcessingStatus | null | undefined {
  if (debug.status === "live") return undefined
  if (debug.status === "idle") return null
  const progress = debug.status === "ready" ? 1 : debug.progress
  const labels: Record<string, string> = { upload: "Uploading video", scenes: "Detecting scenes", frames: "Extracting frames", transcription: "Transcribing audio", faces: "Building face bank", analysis: "Analyzing scenes", ready: "Scenes ready", failed: "Processing paused" }
  return { status: debug.status === "ready" ? "waiting" : debug.status === "failed" ? "failed" : "running",
    phase: debug.status === "ready" ? "scenes" : debug.status, label: labels[debug.status], progress,
    scene_count: Math.round(progress * 2400), transcript_count: Math.round(progress * 320),
    done: Math.round(progress * 100), total: 100 }
}

interface Props {
  debug: WorkspaceDebug; onChange: (value: WorkspaceDebug) => void; onReset: () => void
  accent: { color: string; samples: number; status: string; recompute: () => void }
  frames: number; loading: boolean; job?: ProcessingStatus | null
  onPlaybackHost: (node: HTMLDivElement | null) => void; preparing: boolean
}
export function WorkspaceSettings({ debug, onChange, onReset, accent, frames, loading, job, onPlaybackHost, preparing }: Props) {
  const update = (patch: Partial<WorkspaceDebug>) => onChange({ ...debug, ...patch })
  const beamChanged = Object.entries(DEFAULT_BEAM).some(([key, value]) => debug.beam[key as keyof BeamSettings] !== value)
  const previewing = debug.status !== "live" || debug.position !== "auto" || Boolean(debug.color) || debug.reducedMotion || beamChanged || debug.hideTimeline || debug.blurVideo !== null
  return <section className="workspace-settings" aria-label="Workspace settings">
    <div className="settings-heading"><div><h1>Settings</h1><p>A little room to experiment.</p></div><button className="settings-reset" onClick={onReset} disabled={!previewing} aria-label="Reset previews"><RotateCcw size={15} /></button></div>
    <div className="settings-group"><div className="settings-group-heading"><h2>Video preview</h2></div>
      <div className="settings-row"><span>Playback</span><div ref={onPlaybackHost} /></div>
      <label className="settings-row">Blur video<Switch aria-label="Blur video" checked={debug.blurVideo ?? preparing} onCheckedChange={blurVideo => update({ blurVideo })} /></label>
      <label className="settings-row">Hide timeline<Switch aria-label="Hide timeline" checked={debug.hideTimeline} onCheckedChange={hideTimeline => update({ hideTimeline })} /></label>
    </div>
    <div className="settings-group"><div className="settings-group-heading"><h2>Status bar</h2><span>{previewing ? "Preview" : "Live"}</span></div>
      <label className="settings-row">Display state<select aria-label="Status preview" value={debug.status} onChange={event => update({ status: event.target.value as StatusPreview })}>
        {[["live", "Live project"], ["idle", "Project title"], ["upload", "Uploading"], ["scenes", "Scene detection"], ["frames", "Frame extraction"], ["transcription", "Transcription"], ["faces", "Face bank"], ["analysis", "API analysis"], ["ready", "Ready"], ["failed", "Error"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      {!["live", "idle", "ready"].includes(debug.status) && <label className="settings-progress">Progress <output>{Math.round(debug.progress * 100)}%</output><input aria-label="Preview progress" type="range" min="0" max="100" value={Math.round(debug.progress * 100)} onChange={event => update({ progress: Number(event.target.value) / 100 })} /></label>}
      <label className="settings-row">Dock position<select aria-label="Status position" value={debug.position} onChange={event => update({ position: event.target.value as WorkspaceDebug["position"] })}><option value="auto">Automatic</option><option value="center">Center</option><option value="top">Docked</option></select></label>
    </div>
    <div className="settings-group"><div className="settings-group-heading"><h2>Project color</h2><span>Color Thief · 20 frames</span></div>
      <div className="settings-color"><span className="settings-swatch" style={{ background: accent.color }} /><div><strong>{accent.color.toUpperCase()}</strong><p role="status">{accent.status} · {accent.samples} sampled</p></div><button className="settings-text-button" disabled={loading || !frames || accent.status === "Sampling 20 frames"} onClick={accent.recompute}>Resample</button></div>
      <label className="settings-row">Temporary color preview<input aria-label="Temporary accent color" type="color" value={debug.color || accent.color} onChange={event => update({ color: event.target.value })} /></label>
      {debug.color && <button className="settings-text-button" onClick={() => update({ color: "" })}>Restore automatic color</button>}
    </div>
    <WorkspaceBeamSettings beam={debug.beam} onChange={beam => update({ beam })} changed={beamChanged}
      processingPreview={!["live", "idle", "ready", "failed"].includes(debug.status)} onPreview={processing => update({ status: processing ? "frames" : "idle" })} />
    <div className="settings-group">
      <label className="settings-row">Reduce motion<Switch aria-label="Reduce preview motion" checked={debug.reducedMotion} onCheckedChange={value => update({ reducedMotion: value })} /></label>
      <dl className="settings-diagnostics"><div><dt>Frames available</dt><dd>{frames.toLocaleString()}</dd></div><div><dt>Actual processing</dt><dd>{job?.label || "Idle"}</dd></div><div><dt>Connection</dt><dd>{job?.connection_lost ? "Reconnecting" : "Local server"}</dd></div></dl>
    </div>
    <p className="settings-footnote">Previews stay in this session. Processing keeps its real state.</p>
  </section>
}
