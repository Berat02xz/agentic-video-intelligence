import { mediaUrl, type Video } from "@/lib/video"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { useRef, useState } from "react"
import { SettingsPlaybackControl } from "@/components/settings-playback-control"

export function AmbientVideo({ video, playbackHost }: { video: Video; playbackHost?: HTMLElement | null }) {
  const reduced = useReducedMotion()
  const player = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [notice, setNotice] = useState("")
  const intent = useRef(false)
  function toggle() {
    const node = player.current
    if (!node) return
    setNotice("")
    if (intent.current || !node.paused) { intent.current = false; node.pause(); setPlaying(false); return }
    intent.current = true
    void node.play().then(() => { if (!intent.current) node.pause() }).catch(() => { intent.current = false; setPlaying(false); setNotice("Video could not play. Try again when it has loaded.") })
  }
  return <div className="ambient-preview" aria-label="Video preparation background">
    <video ref={player} key={video.video_id} src={mediaUrl(video.video_id, video.source_path)} aria-label="Source video"
      autoPlay={!reduced} muted loop playsInline preload="auto"
      onPlay={() => setPlaying(true)} onPause={() => { intent.current = false; setPlaying(false) }} onError={() => { intent.current = false; setPlaying(false); setNotice("This video could not be played.") }}
      onLoadedMetadata={event => {
        const node = event.currentTarget
        if (Number.isFinite(node.duration)) node.currentTime = Math.min(60, node.duration * .08)
      }} />
    <SettingsPlaybackControl host={playbackHost} playing={playing} disabled={!video.source_path} onToggle={toggle} notice={notice} />
  </div>
}
