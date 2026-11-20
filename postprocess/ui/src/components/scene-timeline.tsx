import { memo, useEffect, useRef, useState, type PointerEvent, type RefObject } from "react"
import { Repeat2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { TimelinePlayhead } from "@/components/timeline-playhead"
import { SceneThumbnail } from "@/components/scene-thumbnail"
import { formatTime, sceneName, type Scene } from "@/lib/video"

type Entry = { scene: Scene; exiting: boolean }
interface Props {
  active?: boolean
  scenes: Scene[]; loopSceneId?: string | null; onLoop: (scene: Scene) => void; total: number; searchActive: boolean
  scene?: Scene; time: number; videoId: string; onSelect: (scene: Scene) => void; onSeek: (time: number) => void; onReset: () => void
  player: RefObject<HTMLVideoElement | null>
}

/** Stable scene keys animate filtering without rebuilding the video player. */
export const SceneTimeline = memo(function SceneTimeline({ scenes, total, searchActive, scene, time, videoId, loopSceneId, onLoop, onSelect, onSeek, onReset, player, active = true }: Props) {
  const track = useRef<HTMLDivElement>(null)
  const drag = useRef({ startX: 0, moved: false, scrubbing: false })
  const scrollFrame = useRef(0)
  const [viewport, setViewport] = useState({ left: 0, width: 1920, stride: 136 })
  const [entries, setEntries] = useState<Entry[]>(() => scenes.map(scene => ({ scene, exiting: false })))
  useEffect(() => {
    const node = track.current
    if (!node) return
    const measure = () => setViewport({ left: node.scrollLeft, width: node.clientWidth,
      stride: (parseFloat(getComputedStyle(node).getPropertyValue("--timeline-thumb-width")) || 128) + 8 })
    const observer = new ResizeObserver(measure)
    observer.observe(node); measure()
    return () => { observer.disconnect(); cancelAnimationFrame(scrollFrame.current) }
  }, [])
  useEffect(() => {
    if (scenes.length > 80 || entries.length > 80 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
    if (entries.length > 80 && node) {
      const index = entries.findIndex(entry => entry.scene.source.scene_id === scene?.source.scene_id)
      if (index < 0) return
      const left = 12 + index * viewport.stride
      if (left < node.scrollLeft || left + viewport.stride > node.scrollLeft + node.clientWidth) {
        const target = Math.max(0, left - node.clientWidth / 2 + viewport.stride / 2)
        node.scrollTo?.({ left: target, behavior: "instant" })
        setViewport(previous => ({ ...previous, left: target }))
      }
      return
    }
    const active = node?.querySelector<HTMLElement>('[data-timeline-scene][aria-pressed="true"]:not([data-exiting="true"])')
    if (!node || !active) return
    const left = active.getBoundingClientRect().left - node.getBoundingClientRect().left + node.scrollLeft
    if (left < node.scrollLeft || left + active.offsetWidth > node.scrollLeft + node.clientWidth) {
      node.scrollTo?.({ left: Math.max(0, left - node.clientWidth / 2 + active.offsetWidth / 2), behavior: "instant" })
    }
  }, [scene?.source.scene_id, entries, viewport.stride])
  const windowed = entries.length > 80
  const first = windowed ? Math.min(entries.length - 1, Math.max(0, Math.floor(viewport.left / viewport.stride) - 5)) : 0
  const last = windowed ? Math.min(entries.length, Math.ceil((viewport.left + viewport.width) / viewport.stride) + 5) : entries.length
  function scrub(event: PointerEvent<HTMLDivElement>) {
    if (!drag.current.scrubbing || !event.buttons || Math.abs(event.clientX - drag.current.startX) < 4) return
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
    <div className="timeline-track"><div className="filmstrip" ref={track} aria-label="Scene thumbnails" onScroll={() => {
      if (scrollFrame.current) return
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = 0
        if (track.current) setViewport(previous => ({ ...previous, left: track.current!.scrollLeft }))
      })
    }} onWheel={event => { if (!event.ctrlKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) event.currentTarget.scrollLeft += event.deltaY }}
      onPointerDown={event => { drag.current = { startX: event.clientX, moved: false, scrubbing: event.target instanceof Element && Boolean(event.target.closest("[data-timeline-scene]")) } }} onPointerMove={scrub}>
      {first > 0 && <div aria-hidden="true" style={{ flex: `0 0 ${first * viewport.stride - 8}px` }} />}
      {entries.slice(first, last).map(({ scene: item, exiting }, index) => {
        return <div key={item.source.scene_id} className="filmstrip-entry" data-exiting={exiting} aria-hidden={exiting || undefined}>
          <Button variant="ghost" className="filmstrip-scene scene-tile" data-timeline-scene={item.source.scene_id} data-exiting={exiting} data-looped={item.source.scene_id === loopSceneId}
          aria-hidden={exiting || undefined} disabled={exiting} aria-label={`Jump to ${sceneName(item)}`} title={`${sceneName(item)} / ${formatTime(item.source.scene_start_time)} / Double-click to loop`}
          onDoubleClick={() => { if (!drag.current.moved && !exiting) onLoop(item) }} aria-pressed={item === scene} onClick={event => { if (!drag.current.moved || event.detail === 0) onSelect(item) }}>
          <SceneThumbnail scene={item} videoId={videoId} inactive={!active} eager={searchActive || (first + index >= Math.floor(viewport.left / viewport.stride) && first + index < Math.ceil((viewport.left + viewport.width) / viewport.stride))} />
          {item.source.scene_id === loopSceneId && <span className="timeline-loop-label"><Repeat2 />Loop</span>}
          {item === scene && <TimelinePlayhead player={player} scene={item} time={time} />}
          </Button>
        </div>
      })}
      {last < entries.length && <div aria-hidden="true" style={{ flex: `0 0 ${(entries.length - last) * viewport.stride - 8}px` }} />}
      {!scenes.length && <div className="timeline-empty" role="status"><span>No matching scenes</span><Button size="xs" variant="ghost" onClick={onReset}>Clear filters</Button></div>}
    </div>
    </div><span className="sr-only" aria-live="polite">{scenes.length} / {total} scenes</span>
  </section>
})
