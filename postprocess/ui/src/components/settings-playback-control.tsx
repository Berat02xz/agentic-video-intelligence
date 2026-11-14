import { createPortal } from "react-dom"
import { Pause, Play } from "lucide-react"
import { Button } from "@/components/ui/button"

export function SettingsPlaybackControl({ host, playing, disabled, onToggle, notice }: {
  host?: HTMLElement | null; playing: boolean; disabled?: boolean; onToggle: () => void; notice?: string
}) {
  return host ? createPortal(<div className="settings-playback-control">
    <Button variant="ghost" className="settings-playback-button" disabled={disabled} aria-label={playing ? "Pause preview video" : "Play preview video"} onClick={onToggle}>
      {playing ? <Pause /> : <Play />}{playing ? "Pause" : "Play"}
    </Button>
    {notice && <span className="settings-beam-note" role="status">{notice}</span>}
  </div>, host) : null
}
