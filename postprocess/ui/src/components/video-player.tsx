import { useRef, useState, type RefObject } from "react"
import { Pause, Play, ScanFace, Search, Volume2, VolumeX, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useTimelinePlayback } from "@/hooks/use-timeline-playback"
import { FaceFrame } from "@/components/face-frame"
import { formatTime, mediaUrl, type Face, type Scene, type Video } from "@/lib/video"

import type { SeekRequest } from "@/lib/playback"
export type { SeekRequest } from "@/lib/playback"
interface Props {
  video: Video
  scenes: Scene[]
  timelineScenes?: Scene[]
  loopSceneId?: string | null
  scene?: Scene
  mode: string
  autoplay: boolean
  fit?: boolean
  seekRequest: SeekRequest | null
  onMode: (mode: string) => void
  onTime: (time: number) => void
  onFace: (face: Face) => void
  query?: string
  onQuery?: (value: string) => void
  searchRef?: RefObject<HTMLInputElement | null>
  resultCount?: number
  totalCount?: number
  filtered?: boolean
  onReset?: () => void
}

export function VideoPlayer({ video, scenes, timelineScenes = scenes, loopSceneId, scene, mode, autoplay, fit = false, seekRequest,
  onMode, onTime, onFace, query = "", onQuery, searchRef, resultCount, totalCount, filtered, onReset }: Props) {
  const player = useRef<HTMLVideoElement>(null)
  const [muted, setMuted] = useState(true)
  const src = mediaUrl(video.video_id, video.source_path)
  const playback = useTimelinePlayback({ player, scenes: timelineScenes, loopSceneId, mode, autoplay, seekRequest, onMode, onTime })
  const { time, duration, playing, notice } = playback

  const controls = <CardContent className="canvas-playback">
      <div className="transport-row">
        <Button size="icon-sm" variant="default" className="play-button" aria-label={playing ? "Pause video" : "Play video"} title={playing ? "Pause video" : "Play video"} disabled={!src || !duration} onClick={playback.toggle}>{playing ? <Pause /> : <Play />}</Button>
        <span className="player-time whitespace-nowrap tabular-nums">{formatTime(time)} <span className="text-muted-foreground">/ {formatTime(duration)}</span></span>
        <div className="ml-auto flex items-center gap-0.5 pl-1">
          <Button size="icon-sm" variant="ghost" aria-label={muted ? "Enable audio" : "Mute audio"} title={muted ? "Enable audio" : "Mute audio"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Toggle saved frame" title="Saved frame" aria-pressed={mode === "frame"} disabled={!scene} onClick={() => onMode(mode === "frame" ? "video" : "frame")}><ScanFace /></Button>
        </div>
        <div className="player-search"><Search /><input ref={searchRef} type="search" value={query} onChange={event => onQuery?.(event.target.value)} placeholder="Search video..." aria-label="Search video"
          onKeyDown={event => { if (event.key === "Escape" && filtered) { event.stopPropagation(); onReset?.() } }} />
          {filtered && <><span className="search-result-count" aria-live="polite">{resultCount} / {totalCount}</span><Button variant="ghost" size="icon-xs" aria-label="Clear search and filters" onClick={onReset}><X /></Button></>}
        </div>
      </div>
      {notice && <p className="playback-notice" role="status">{notice}</p>}
    </CardContent>

  return <Card className="canvas-preview" data-fit={fit}>
    <div className="media-stage">
      <video ref={player} src={src} poster={mediaUrl(video.video_id, scenes[0]?.source.frame_path)} className="size-full object-contain" hidden={mode === "frame"} muted={muted} playsInline preload="metadata"
        aria-label="Source video" onPlay={playback.onPlay} onPause={playback.onPause}
        onLoadedMetadata={playback.onLoadedMetadata} onTimeUpdate={playback.onTimeUpdate} onSeeked={playback.onSeeked}
        onEnded={playback.onEnded} onWaiting={playback.onWaiting} onPlaying={playback.onPlaying}
        onError={() => playback.setNotice("Source video unavailable. Use the frame toggle to inspect the saved image.")} />
      {mode === "frame" && scene && <FaceFrame videoId={video.video_id} scene={scene} boxes onFace={onFace} presentation={fit ? "fit" : "fill"} />}
      {mode === "video" && !src && <div className="absolute inset-0 grid place-content-center p-6 text-center text-sm text-neutral-400">Original video unavailable. Saved frames are still available.</div>}
    </div>
    {mode === "frame" && scene && <div className="frame-caption"><span>Saved frame · {formatTime(scene.source.frame_timestamp, true)}</span><span>{scene.source.faces.length} face{scene.source.faces.length === 1 ? "" : "s"} detected</span></div>}
    {controls}

  </Card>
}
