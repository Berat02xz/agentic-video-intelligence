import { ChevronDown } from "lucide-react"
import { Switch } from "@/components/ui/switch"
import { DEFAULT_BEAM, type BeamSettings } from "@/lib/beam-settings"

interface Props {
  beam: BeamSettings; onChange: (value: BeamSettings) => void; changed: boolean
  processingPreview: boolean; onPreview: (processing: boolean) => void
}

export function WorkspaceBeamSettings({ beam, onChange, changed, processingPreview, onPreview }: Props) {
  return <details className="settings-disclosure"><summary>Search pulse<ChevronDown aria-hidden="true" /></summary><div className="settings-disclosure-content" role="group" aria-label="Search pulse settings">
    <label className="settings-row">Inner pulse<Switch aria-label="Enable search pulse" checked={beam.enabled} onCheckedChange={enabled => onChange({ ...beam, enabled })} /></label>
    {([
      ["strength", "Strength", 0, 1, .05, ""],
      ["glowSize", "Glow spread", .25, 2.5, .05, "?"],
      ["duration", "Cycle duration", 1.5, 8, .1, "s"],
    ] as const).map(([key, label, min, max, step, unit]) => <label className="settings-progress" key={key}>{label}<output>{beam[key].toFixed(2)}{unit}</output><input aria-label={`Pulse ${label.toLowerCase()}`} type="range" min={min} max={max} step={step} value={beam[key]} onChange={event => onChange({ ...beam, [key]: Number(event.target.value) })} /></label>)}
    <div className="settings-inline-actions">
      <button className="settings-text-button" onClick={() => onPreview(!processingPreview)}>{processingPreview ? "Stop pulse preview" : "Preview processing pulse"}</button>
      <button className="settings-text-button" disabled={!changed} onClick={() => onChange(DEFAULT_BEAM)}>Reset pulse</button>
    </div>
  </div></details>
}
