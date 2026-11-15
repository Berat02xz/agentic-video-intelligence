import { memo, useRef, useState, type RefObject } from "react"
import { createPortal } from "react-dom"
import { Pause, Play, ScanFace, Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useTimelinePlayback } from "@/hooks/use-timeline-playback"
import { FaceFrame } from "@/components/face-frame"
import { SettingsPlaybackControl } from "@/components/settings-playback-control"
import { formatTime, mediaUrl, type Face, type Scene, type Video } from "@/lib/video"
import { FullscreenControl } from "@/components/fullscreen-control"

import type { SeekRequest } from "@/lib/playback"
export type { SeekRequest } from "@/lib/playback"
export interface PlaybackHosts { play: HTMLElement | null; time: HTMLElement | null; actions: HTMLElement | null; preview?: HTMLElement | null }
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
  onDuration?: (duration: number) => void
  controlsHosts?: PlaybackHosts
  mediaRef?: RefObject<HTMLVideoElement | null>
}

export const VideoPlayer = memo(function VideoPlayer({ video, scenes, timelineScenes = scenes, loopSceneId, scene, mode, autoplay, fit = false, seekRequest,
  onMode, onTime, onFace, onDuration, controlsHosts, mediaRef }: Props) {
  const localPlayer = useRef<HTMLVideoElement>(null)
  const player = mediaRef || localPlayer
  const [muted, setMuted] = useState(true)
  const src = mediaUrl(video.video_id, video.source_path)
  const playback = useTimelinePlayback({ player, scenes: timelineScenes, loopSceneId, mode, autoplay, seekRequest, onMode, onTime })
  const { time, duration, playing, notice } = playback

  const playControl = <Button type="button" size="icon-sm" variant="default" className="play-button" aria-label={playing ? "Pause video" : "Play video"} title={playing ? "Pause video" : "Play video"} disabled={!src || !duration} onClick={playback.toggle}>{playing ? <Pause /> : <Play />}</Button>
  const showHours = Math.round(duration) >= 3600
  const timeControl = <span className="player-time whitespace-nowrap tabular-nums" aria-label="Playback time">{formatTime(time, false, showHours)} <span className="text-muted-foreground">/ {formatTime(duration, false, showHours)}</span></span>
  const secondaryControls = <div className="player-actions">
          <Button size="icon-sm" variant="ghost" aria-label={muted ? "Enable audio" : "Mute audio"} title={muted ? "Enable audio" : "Mute audio"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Toggle saved frame" title="Saved frame" aria-pressed={mode === "frame"} disabled={!scene?.source.frame_path} onClick={() => onMode(mode === "frame" ? "video" : "frame")}><ScanFace /></Button>
          <FullscreenControl />
        </div>
  const playbackNotice = notice && <p className="playback-notice" role="status">{notice}</p>
  const controls = controlsHosts ? <>
    {controlsHosts.play && createPortal(playControl, controlsHosts.play)}
    {controlsHosts.time && createPortal(timeControl, controlsHosts.time)}
    {controlsHosts.actions && createPortal(<>{secondaryControls}{playbackNotice}</>, controlsHosts.actions)}
  </> : <CardContent className="canvas-playback"><div className="transport-row">{playControl}{timeControl}{secondaryControls}</div>{playbackNotice}</CardContent>

  return <Card className="canvas-preview" data-fit={fit}>
    <div className="media-stage">
      <video ref={player} src={src} poster={mediaUrl(video.video_id, scenes[0]?.source.frame_path)} className="size-full object-contain" hidden={mode === "frame"} muted={muted} playsInline preload="metadata"
        aria-label="Source video" onPlay={playback.onPlay} onPause={playback.onPause}
        onLoadedMetadata={event => { playback.onLoadedMetadata(); onDuration?.(event.currentTarget.duration) }} onTimeUpdate={playback.onTimeUpdate} onSeeked={playback.onSeeked}
        onEnded={playback.onEnded} onWaiting={playback.onWaiting} onPlaying={playback.onPlaying}
        onError={() => playback.setNotice(video.has_analysis === false ? "This video could not be played. Try an MP4 (H.264) or WebM video." : "Source video unavailable. Use the frame toggle to inspect the saved image.")} />
      {mode === "frame" && scene && <FaceFrame videoId={video.video_id} scene={scene} boxes onFace={onFace} presentation={fit ? "fit" : "fill"} />}
      {mode === "video" && !src && <div className="absolute inset-0 grid place-content-center p-6 text-center text-sm text-neutral-400">Original video unavailable. Saved frames are still available.</div>}
    </div>
    {mode === "frame" && scene && <div className="frame-caption"><span>Saved frame · {formatTime(scene.source.frame_timestamp, true)}</span><span>{scene.source.faces.length} face{scene.source.faces.length === 1 ? "" : "s"} detected</span></div>}
    {controls}
    <SettingsPlaybackControl host={controlsHosts?.preview} playing={playing} disabled={!src || !duration} onToggle={playback.toggle} notice={notice} />

  </Card>
})
