import { useState } from "react"
import { Switch } from "@/components/ui/switch"
import { BEAM_PALETTES, BEAM_STYLES, DEFAULT_BEAM, type BeamSettings } from "@/lib/beam-settings"

interface Props {
  beam: BeamSettings; onChange: (value: BeamSettings) => void; changed: boolean
  processingPreview: boolean; onPreview: (processing: boolean) => void
}

export function WorkspaceBeamSettings({ beam, onChange, changed, processingPreview, onPreview }: Props) {
  const [copyStatus, setCopyStatus] = useState("")
  const update = (patch: Partial<BeamSettings>) => { onChange({ ...beam, ...patch }); setCopyStatus("") }
  return <div className="settings-group" role="group" aria-label="Border beam settings">
    <div className="settings-group-heading"><h2>Border beam</h2><button className="settings-text-button" disabled={!changed} onClick={() => { onChange(DEFAULT_BEAM); setCopyStatus("") }}>Reset beam</button></div>
    <label className="settings-row">Enable beam<Switch aria-label="Enable border beam" checked={beam.enabled} onCheckedChange={enabled => update({ enabled })} /></label>
    <label className="settings-row">Show beam<select aria-label="Beam visibility" value={beam.activation} onChange={event => update({ activation: event.target.value as BeamSettings["activation"] })}><option value="always">Always</option><option value="interactive">Focus, search or processing</option></select></label>
    <label className="settings-row">Search style<select aria-label="Search beam style" value={beam.size} onChange={event => update({ size: event.target.value as BeamSettings["size"] })}>{BEAM_STYLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="settings-row">Processing style<select aria-label="Processing beam style" value={beam.processingSize} onChange={event => update({ processingSize: event.target.value as BeamSettings["processingSize"] })}>{BEAM_STYLES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    <label className="settings-row">Palette<select aria-label="Beam palette" value={beam.palette} onChange={event => update({ palette: event.target.value as BeamSettings["palette"] })}>{BEAM_PALETTES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {([
      ["strength", "Strength", 0, 1, .05, ""], ["brightness", "Brightness", .5, 3, .1, "×"],
      ["saturation", "Saturation", 0, 3, .1, "×"], ["glowSize", "Glow spread", .25, 2.5, .05, "×"],
      ["duration", "Cycle duration", 1.5, 8, .1, "s"],
    ] as const).map(([key, label, min, max, step, unit]) => <label className="settings-progress" key={key}>{label}<output>{beam[key].toFixed(2)}{unit}</output><input aria-label={`Beam ${label.toLowerCase()}`} type="range" min={min} max={max} step={step} value={beam[key]} onChange={event => update({ [key]: Number(event.target.value) })} /></label>)}
    <label className="settings-row">Animate colors<Switch aria-label="Animate beam colors" disabled={beam.palette === "accent"} checked={beam.palette !== "accent" && beam.animatedColors} onCheckedChange={animatedColors => update({ animatedColors })} /></label>
    <div className="settings-beam-actions"><button className="settings-text-button" onClick={() => onPreview(!processingPreview)}>{processingPreview ? "Preview search beam" : "Preview processing beam"}</button>
      <button className="settings-text-button" onClick={async () => { try { await navigator.clipboard.writeText(JSON.stringify(beam, null, 2)); setCopyStatus("Beam settings copied") } catch { setCopyStatus("Select the settings below to copy") } }}>Copy settings</button></div>
    <p className="settings-beam-note">Changes apply live to the bar. Disable the beam to stop its animation. Reduce motion also disables it.</p>
    <p className="settings-beam-note" role="status">{copyStatus}</p>
    {copyStatus === "Select the settings below to copy" && <textarea className="settings-beam-export" aria-label="Beam settings to copy" readOnly value={JSON.stringify(beam, null, 2)} onFocus={event => event.currentTarget.select()} />}
  </div>
}
