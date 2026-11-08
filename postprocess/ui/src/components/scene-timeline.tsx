import { useEffect, useRef, useState, type PointerEvent } from "react"
import { Repeat2 } from "lucide-react"
import { Highlight } from "@/components/highlight"
import { Button } from "@/components/ui/button"
import { formatTime, mediaUrl, sceneMatch, sceneName, type Scene } from "@/lib/video"

type Entry = { scene: Scene; exiting: boolean }
interface Props { scenes: Scene[]; loopSceneId?: string | null; onLoop: (scene: Scene) => void; total: number; query: string; scene?: Scene; time: number; videoId: string; onSelect: (scene: Scene) => void; onSeek: (time: number) => void; onReset: () => void }

/** Stable scene keys animate filtering without rebuilding the video player. */
export function SceneTimeline({ scenes, total, query, scene, time, videoId, loopSceneId, onLoop, onSelect, onSeek, onReset }: Props) {
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef({ startX: 0, moved: false })
  const [entries, setEntries] = useState<Entry[]>(() => scenes.map(scene => ({ scene, exiting: false })))
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setEntries(scenes.map(scene => ({ scene, exiting: false }))); return
    }
    setEntries(previous => {
      const next = new Map(scenes.map(scene => [scene.source.scene_id, scene]))
      const old = new Set(previous.map(entry => entry.scene.source.scene_id))
      return [...previous.map(entry => ({ scene: next.get(entry.scene.source.scene_id) || entry.scene, exiting: !next.has(entry.scene.source.scene_id) })),
        ...scenes.filter(scene => !old.has(scene.source.scene_id)).map(scene => ({ scene, exiting: false }))]
        .sort((a, b) => a.scene.source.scene_start_time - b.scene.source.scene_start_time)
    })
    const timer = setTimeout(() => setEntries(current => current.filter(entry => !entry.exiting)), 190)
    return () => clearTimeout(timer)
  }, [scenes])
  useEffect(() => {
    const node = track.current
    const active = node?.querySelector<HTMLElement>('[aria-pressed="true"]:not([data-exiting="true"])')
    if (!node || !active) return
    if (active.offsetLeft < node.scrollLeft || active.offsetLeft + active.offsetWidth > node.scrollLeft + node.clientWidth) {
      node.scrollTo?.({ left: Math.max(0, active.offsetLeft - node.clientWidth / 2 + active.offsetWidth / 2), behavior: "instant" })
    }
  }, [scene?.source.scene_id, entries])
  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (!event.buttons || Math.abs(event.clientX - drag.current.startX) < 4) return
    drag.current.moved = true
    const button = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-timeline-scene]')
    if (!button || button.dataset.exiting === "true") return
    const item = scenes.find(scene => scene.source.scene_id === button.dataset.timelineScene)
    if (!item) return
    const rect = button.getBoundingClientRect()
    const fraction = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    onSeek(item.source.scene_start_time + fraction * (item.source.scene_end_time - item.source.scene_start_time))
  }
  return <section className="timeline-composition" aria-label="Scene timeline">
    <div className="timeline-track"><div className="filmstrip" ref={track} aria-label="Scene thumbnails" onWheel={event => { if (!event.ctrlKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY }}
      onPointerDown={event => { drag.current = { startX: event.clientX, moved: false } }} onPointerMove={scrub}>
      {entries.map(({ scene: item, exiting }) => {
        const match = sceneMatch(item, query)
        return <Button key={item.source.scene_id} variant="ghost" className="filmstrip-scene" data-timeline-scene={item.source.scene_id} data-exiting={exiting} data-looped={item.source.scene_id === loopSceneId}
          aria-hidden={exiting || undefined} disabled={exiting} aria-label={`Jump to ${sceneName(item)}`} title={`${sceneName(item)} / ${formatTime(item.source.scene_start_time)}${match ? ` / ${match.label}: ${match.text}` : ""} / Double-click to loop`}
          onDoubleClick={() => { if (!drag.current.moved && !exiting) onLoop(item) }} aria-pressed={item === scene} onClick={event => { if (!drag.current.moved || event.detail === 0) onSelect(item) }}>
          <img src={mediaUrl(videoId, item.source.frame_path)} alt="" loading="lazy" draggable={false} />
          {item.source.scene_id === loopSceneId && <span className="timeline-loop-label"><Repeat2 />Loop</span>}
          {!match && <span className="filmstrip-number">{sceneName(item)}</span>}
          {match ? <span className="timeline-match"><span>{match.label}</span><span><Highlight text={match.text} query={query} /></span></span> : <span className="filmstrip-time">{formatTime(item.source.scene_start_time)}</span>}
          {item === scene && <span className="strip-playhead" style={{ left: `${Math.max(0, Math.min(100, (time - item.source.scene_start_time) / (item.source.scene_end_time - item.source.scene_start_time) * 100))}%` }} />}
        </Button>
      })}
      {!scenes.length && <div className="timeline-empty" role="status"><span>No matching scenes</span><Button size="xs" variant="ghost" onClick={onReset}>Clear filters</Button></div>}
    </div>
    </div><span className="sr-only" aria-live="polite">{scenes.length} / {total} scenes</span>
  </section>
}
