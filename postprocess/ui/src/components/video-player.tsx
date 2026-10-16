import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Maximize, Pause, Play, Repeat2, Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Label } from "@/components/ui/label"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { FaceFrame } from "@/components/face-frame"
import { formatTime, mediaUrl, sceneAtTime, sceneName, type Face, type Scene, type Video } from "@/lib/video"

export interface SeekRequest { time: number; serial: number; play: boolean }
interface Props {
  video: Video
  scenes: Scene[]
  scene?: Scene
  mode: string
  boxes: boolean
  autoplay: boolean
  seekRequest: SeekRequest | null
  onMode: (mode: string) => void
  onBoxes: (boxes: boolean) => void
  onTime: (time: number) => void
  onSelect: (scene: Scene) => void
  onFace: (face: Face) => void
}

export function VideoPlayer({ video, scenes, scene, mode, boxes, autoplay, seekRequest,
  onMode, onBoxes, onTime, onSelect, onFace }: Props) {
  const player = useRef<HTMLVideoElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const pendingSeek = useRef(0)
  const scrubbing = useRef(false)
  const loopAnchor = useRef<Scene | undefined>(undefined)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(scenes.at(-1)?.source.scene_end_time || 0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [loop, setLoop] = useState(false)
  const [speed, setSpeed] = useState("1")
  const [notice, setNotice] = useState("")
  const src = mediaUrl(video.video_id, video.source_path)
  const index = scene ? scenes.indexOf(scene) : -1

  const tryPlay = () => {
    player.current?.play().catch(() => setNotice("Press play to start playback."))
  }

  useEffect(() => {
    const node = player.current
    return () => { node?.pause(); node?.removeAttribute("src"); node?.load() }
  }, [])

  useEffect(() => {
    if (!seekRequest) return
    pendingSeek.current = seekRequest.time
    setTime(seekRequest.time)
    loopAnchor.current = scene
    if (player.current && player.current.readyState >= 1) player.current.currentTime = seekRequest.time
    if (seekRequest.play && mode === "video") tryPlay()
    // A selected scene is carried by the explicit request; ordinary playback must not seek.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekRequest])

  useEffect(() => {
    if (mode !== "video") player.current?.pause()
    else if (autoplay && src) tryPlay()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, src, autoplay])

  useEffect(() => {
    const stopWhenHidden = () => { if (document.hidden) player.current?.pause() }
    document.addEventListener("visibilitychange", stopWhenHidden)
    return () => document.removeEventListener("visibilitychange", stopWhenHidden)
  }, [])

  function seek(value: number) {
    const target = Math.max(0, Math.min(duration, value))
    loopAnchor.current = sceneAtTime(scenes, target)
    pendingSeek.current = target
    setTime(target)
    if (player.current && player.current.readyState >= 1) player.current.currentTime = target
    onTime(target)
  }

  function updateTime() {
    const node = player.current
    if (!node || scrubbing.current) return
    const anchor = loopAnchor.current
    if (loop && anchor && node.currentTime >= anchor.source.scene_end_time) {
      seek(anchor.source.scene_start_time)
      return
    }
    setTime(node.currentTime)
    onTime(node.currentTime)
  }

  return <Card className="shrink-0 gap-0 overflow-hidden py-0">
    <CardHeader className="flex h-12 flex-row items-center justify-between gap-3 px-4 py-0 @4xl/main:h-14">
      <Tabs value={mode} onValueChange={onMode}>
        <TabsList><TabsTrigger value="video">Video</TabsTrigger><TabsTrigger value="frame">Frame</TabsTrigger></TabsList>
      </Tabs>
      {mode === "frame" ? <div className="flex items-center gap-2"><Label htmlFor="face-boxes" className="text-xs font-normal text-muted-foreground">Face boxes</Label><Switch id="face-boxes" checked={boxes} onCheckedChange={onBoxes} aria-label="Show detected face boxes" /></div>
        : <Badge variant="outline" className="font-normal">{scene ? sceneName(scene) : "Source video"}</Badge>}
    </CardHeader>
    <div ref={stage} className="media-stage relative h-[min(20dvh,300px)] w-full overflow-hidden bg-black @4xl/main:h-[min(34dvh,420px)]">
      <video ref={player} src={src} className="size-full object-contain" hidden={mode !== "video"} muted={muted} playsInline preload="metadata"
        aria-label="Source video" onPlay={() => { setPlaying(true); setNotice("") }} onPause={() => setPlaying(false)}
        onLoadedMetadata={event => {
          const node = event.currentTarget
          if (Number.isFinite(node.duration)) setDuration(node.duration)
          node.currentTime = Math.min(pendingSeek.current, node.duration || pendingSeek.current)
          node.playbackRate = Number(speed)
          if (mode === "video" && autoplay) tryPlay()
        }} onTimeUpdate={updateTime}
        onEnded={() => {
          if (loop && loopAnchor.current) { seek(loopAnchor.current.source.scene_start_time); tryPlay() }
          else setPlaying(false)
        }} onError={() => setNotice("Source video unavailable. Use Frame to inspect the saved image.")} />
      {mode === "frame" && scene && <FaceFrame videoId={video.video_id} scene={scene} boxes={boxes} onFace={onFace} />}
      {mode === "video" && !src && <div className="absolute inset-0 grid place-content-center p-6 text-center text-sm text-neutral-400">Original video unavailable. Saved frames are still available.</div>}
    </div>
    {mode === "frame" && scene && <div className="flex justify-between gap-3 border-b px-4 py-2 text-[10px] text-muted-foreground"><span>Saved frame · {formatTime(scene.source.frame_timestamp, true)}</span><span>{scene.source.faces.length} face{scene.source.faces.length === 1 ? "" : "s"} detected</span></div>}
    <CardContent className="space-y-2 p-3 sm:px-4 @4xl/main:space-y-3">
      <div className="flex items-center gap-0.5 overflow-x-auto">
        <Button size="icon-sm" variant="ghost" aria-label="Previous scene" title="Previous scene" disabled={index <= 0} onClick={() => onSelect(scenes[index - 1])}><ChevronLeft /></Button>
        <Button size="icon-sm" variant="secondary" aria-label={playing ? "Pause video" : "Play video"} title={playing ? "Pause video" : "Play video"} disabled={!src} onClick={() => {
          onMode("video")
          if (playing) player.current?.pause(); else tryPlay()
        }}>{playing ? <Pause /> : <Play />}</Button>
        <Button size="icon-sm" variant="ghost" aria-label="Next scene" title="Next scene" disabled={index < 0 || index >= scenes.length - 1} onClick={() => onSelect(scenes[index + 1])}><ChevronRight /></Button>
        <span className="pl-1 font-mono text-[11px] whitespace-nowrap tabular-nums">{formatTime(time)} <span className="text-muted-foreground">/ {formatTime(duration)}</span></span>
        <div className="ml-auto flex items-center gap-0.5 pl-1">
          <Button size="icon-sm" variant={loop ? "secondary" : "ghost"} aria-label="Loop selected scene" title="Loop selected scene" aria-pressed={loop} onClick={() => { loopAnchor.current = scene; setLoop(!loop) }}><Repeat2 /></Button>
          <Button size="icon-sm" variant="ghost" aria-label={muted ? "Enable audio" : "Mute audio"} title={muted ? "Enable audio" : "Mute audio"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Button>
          <Select value={speed} onValueChange={value => { setSpeed(value); if (player.current) player.current.playbackRate = Number(value) }}>
            <SelectTrigger className="h-8 w-[65px] px-2 text-xs" aria-label="Playback speed"><SelectValue /></SelectTrigger>
            <SelectContent>{["0.75", "1", "1.25", "1.5", "2"].map(value => <SelectItem key={value} value={value}>{value}×</SelectItem>)}</SelectContent>
          </Select>
          <Button size="icon-sm" variant="ghost" className="hidden sm:inline-flex" aria-label="Fullscreen media" title="Fullscreen media" onClick={() => { stage.current?.requestFullscreen?.().catch(() => setNotice("Fullscreen is unavailable in this browser.")) }}><Maximize /></Button>
        </div>
      </div>
      <Slider aria-label="Video timeline" aria-valuetext={`${formatTime(time, true)} of ${formatTime(duration)}`} min={0} max={Math.max(.1, duration)} step={.1}
        value={[Math.min(time, duration)]} disabled={!src || !duration}
        onPointerDownCapture={() => { scrubbing.current = true }}
        onPointerUpCapture={() => { scrubbing.current = false }}
        onPointerCancel={() => { scrubbing.current = false }} onBlur={() => { scrubbing.current = false }}
        onValueChange={values => { onMode("video"); seek(values[0]) }}
        onValueCommit={values => { scrubbing.current = false; seek(values[0]) }} />
      <div className="flex h-1 gap-px overflow-hidden rounded-full" aria-hidden="true">{scenes.map(item => <span key={item.source.scene_id}
        className={item === scene ? "bg-primary" : item.source.dialogue_context.length ? "bg-primary/35" : "bg-muted"}
        style={{ flexGrow: item.source.scene_end_time - item.source.scene_start_time }} />)}</div>
      {notice && <p className="text-xs text-muted-foreground" role="status">{notice}</p>}
    </CardContent>
  </Card>
}
