import { useEffect, useState } from "react"
import { Maximize, Minimize } from "lucide-react"
import { Button } from "@/components/ui/button"

export function FullscreenControl() {
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))
  const [error, setError] = useState("")
  const supported = typeof document.documentElement.requestFullscreen === "function" && document.fullscreenEnabled !== false
  useEffect(() => {
    const sync = () => { setFullscreen(Boolean(document.fullscreenElement)); setError("") }
    document.addEventListener("fullscreenchange", sync)
    return () => document.removeEventListener("fullscreenchange", sync)
  }, [])
  async function toggle() {
    setError("")
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { setError("Fullscreen could not be opened. Try again from your browser window.") }
  }
  const label = fullscreen ? "Exit fullscreen" : "Enter fullscreen"
  return <>
    <Button size="icon-sm" variant="ghost" aria-label={label} title={supported ? label : "Fullscreen is unavailable in this browser"}
      aria-pressed={fullscreen} disabled={!supported} onClick={() => { void toggle() }}>{fullscreen ? <Minimize /> : <Maximize />}</Button>
    {error && <span className="playback-notice" role="status">{error}</span>}
  </>
}
