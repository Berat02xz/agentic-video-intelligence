import type { ProcessingStatus } from "@/lib/video"

export type ServiceTier = "standard" | "flex"

export type StatusPreview =
  | "live" | "idle" | "upload" | "scenes" | "frames" | "transcription" | "faces" | "analysis" | "ready" | "failed"
  | "searching" | "results" | "empty"

export type SearchPreview = "idle" | "searching" | "results" | "empty"

const STATUS_OPTIONS: [StatusPreview, string][] = [
  ["live", "Live project"],
  ["idle", "Project title (idle)"],
  ["searching", "Search · busy"],
  ["results", "Search · results"],
  ["empty", "Search · no matches"],
  ["upload", "Uploading"],
  ["scenes", "Scene detection"],
  ["frames", "Frame extraction"],
  ["transcription", "Transcription"],
  ["faces", "Face bank"],
  ["analysis", "API analysis"],
  ["ready", "Stage ready"],
  ["failed", "Processing paused"],
]

/** Force the footer status/search bar without starting a job. */
export function previewProcessing(status: StatusPreview, progress: number): ProcessingStatus | null | undefined {
  if (status === "live") return undefined
  if (status === "idle" || status === "searching" || status === "results" || status === "empty") return null
  const value = status === "ready" ? 1 : progress
  const labels: Record<string, string> = {
    upload: "Uploading video", scenes: "Detecting scenes", frames: "Extracting frames",
    transcription: "Transcribing audio", faces: "Building face bank", analysis: "Analyzing scenes",
    ready: "Scenes ready", failed: "Processing paused",
  }
  return {
    status: status === "ready" ? "waiting" : status === "failed" ? "failed" : "running",
    phase: status === "ready" ? "scenes" : status,
    label: labels[status], progress: value,
    scene_count: Math.round(value * 2400), transcript_count: Math.round(value * 320),
    done: Math.round(value * 100), total: 100,
    message: status === "failed" ? "A stage could not finish. Retry to continue saved work." : undefined,
  }
}

export function searchPreviewFor(status: StatusPreview): SearchPreview | null {
  if (status === "idle" || status === "searching" || status === "results" || status === "empty") return status
  return null
}

interface Props {
  tier: ServiceTier
  onTier: (tier: ServiceTier) => void
  status: StatusPreview
  onStatus: (status: StatusPreview) => void
  progress: number
  onProgress: (progress: number) => void
}

export function WorkspaceSettings({ tier, onTier, status, onStatus, progress, onProgress }: Props) {
  const showProgress = !["live", "idle", "ready", "searching", "results", "empty", "failed"].includes(status)
  return <section className="workspace-settings" aria-label="Admin tools">
    <div className="settings-heading">
      <div>
        <h1>Admin</h1>
        <p>Processing tier and status-bar previews for this session.</p>
      </div>
    </div>
    <fieldset className="admin-group" aria-describedby="api-tier-hint">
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
    </fieldset>
    <fieldset className="admin-group">
      <legend>Status bar</legend>
      <label className="settings-row admin-status-row">
        <span>Display state</span>
        <select aria-label="Status preview" value={status} onChange={event => onStatus(event.target.value as StatusPreview)}>
          {STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {showProgress && <label className="settings-progress admin-progress">
        Progress <output>{Math.round(progress * 100)}%</output>
        <input aria-label="Preview progress" type="range" min="0" max="100" value={Math.round(progress * 100)}
          onChange={event => onProgress(Number(event.target.value) / 100)} />
      </label>}
      <p className="admin-hint">Previews apply to the footer only. Upload, search, and API processing stay unchanged.</p>
    </fieldset>
  </section>
}