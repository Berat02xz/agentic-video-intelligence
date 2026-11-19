import { mediaUrl, type Video } from "@/lib/video"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { useRef } from "react"
export function AmbientVideo({ video }: { video: Video }) {
  const reduced = useReducedMotion()
  const player = useRef<HTMLVideoElement>(null)
  return <div className="ambient-preview" aria-label="Video preparation background">
    <video ref={player} key={video.video_id} src={mediaUrl(video.video_id, video.source_path)} aria-label="Source video"
      autoPlay={!reduced} muted loop playsInline preload="auto"
      onError={() => {}}
      onLoadedMetadata={event => {
        const node = event.currentTarget
        if (Number.isFinite(node.duration)) node.currentTime = Math.min(60, node.duration * .08)
      }} />
  </div>
}
