import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { X } from "lucide-react"
import { SceneThumbnail } from "@/components/scene-thumbnail"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatTime, sceneName, type Scene } from "@/lib/video"

const SceneRow = memo(function SceneRow({ scene, videoId, active, eager, onSelect }: {
  scene: Scene; videoId: string; active: boolean; eager: boolean; onSelect: (scene: Scene) => void
}) {
  return <Button variant="ghost" className="scene-row scene-tile" data-scene-id={scene.source.scene_id}
    aria-label={`Select ${sceneName(scene)} at ${formatTime(scene.source.scene_start_time)}`} aria-pressed={active} onClick={() => onSelect(scene)}>
    <SceneThumbnail scene={scene} videoId={videoId} eager={eager} labelled />
  </Button>
})

interface Props {
  scenes: Scene[]; total: number; videoId: string; activeId: string; loading: boolean
  searchActive: boolean; characters: string[]; scope: string; counts: [string, string, number][]
  onScope: (value: string) => void; onCharacter: (value: string) => void
  onSelect: (scene: Scene) => void; onReset: () => void; pending?: boolean
}
export const SceneBrowser = memo(function SceneBrowser(props: Props) {
  const scroll = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const [viewport, setViewport] = useState({ top: 0, height: 600, stride: 54, columns: 3 })
  useEffect(() => {
    const node = scroll.current
    if (!node) return
    const measure = () => {
      const width = node.clientWidth || 600
      const style = getComputedStyle(node)
      const thumbWidth = parseFloat(style.getPropertyValue("--timeline-thumb-width")) || 128
      const thumbHeight = parseFloat(style.getPropertyValue("--timeline-thumb-height")) || 46
      const columns = Math.max(1, Math.floor((width - 4 + 8) / (thumbWidth + 8)))
      const stride = thumbHeight + 8
      setViewport({ top: node.scrollTop, height: node.clientHeight, stride, columns })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(node); measure()
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current) }
  }, [])
  useLayoutEffect(() => {
    // Avoid forcing layout by writing scrollTop on every search while already at zero.
    if (!viewport.top) return
    if (scroll.current) scroll.current.scrollTop = 0
    setViewport(previous => previous.top ? { ...previous, top: 0 } : previous)
  }, [props.scenes])
  const rows = Math.ceil(props.scenes.length / viewport.columns), windowed = rows > 30
  const visibleFirst = Math.floor(viewport.top / viewport.stride), visibleLast = Math.ceil((viewport.top + viewport.height) / viewport.stride)
  const first = windowed ? Math.min(rows - 1, Math.max(0, Math.floor(viewport.top / viewport.stride) - 3)) : 0
  const last = windowed ? Math.min(rows, Math.ceil((viewport.top + viewport.height) / viewport.stride) + 3) : rows
  return <section className="scene-browser" aria-label="Scene browser" aria-busy={props.pending}>
    <div className="scene-filters">
      <Tabs value={props.scope} onValueChange={props.onScope}><TabsList className="w-full">{props.counts.filter(([value]) => value !== "unknown").map(([value, label, count]) => <TabsTrigger value={value} key={value} className="flex-1 px-1 text-xs"><span className="scene-filter-label">{label}</span><span className="scene-filter-count">{count}</span></TabsTrigger>)}</TabsList></Tabs>
      {props.characters.length > 0 && <Button size="xs" variant="secondary" aria-label="Clear character filter" onClick={() => props.onCharacter("")}>{props.characters.length > 1 ? `${props.characters.length} characters` : props.characters[0] === "unknown" ? "Unidentified" : props.characters[0].replace("character_", "Character ")}<X /></Button>}
    </div>
    <div className="scene-scroll" ref={scroll} tabIndex={0} role="region" aria-label="Scrollable scenes" onScroll={() => {
      if (frame.current) return
      frame.current = requestAnimationFrame(() => {
        frame.current = 0
        if (scroll.current) setViewport(previous => ({ ...previous, top: scroll.current!.scrollTop }))
      })
    }}>
      <div className="scene-list" style={{ "--scene-columns": viewport.columns } as CSSProperties}>
        {first > 0 && <div aria-hidden="true" style={{ gridColumn: "1 / -1", height: first * viewport.stride - 8 }} />}
        {props.loading ? Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="scene-frame-skeleton" />) : props.scenes.slice(first * viewport.columns, last * viewport.columns).map((scene, index) => {
          const row = first + Math.floor(index / viewport.columns)
          // Native lazy loading can defer visible rows while the dock is translated offscreen.
          return <SceneRow key={scene.source.scene_id} scene={scene} videoId={props.videoId} active={scene.source.scene_id === props.activeId} eager={props.searchActive || (row >= visibleFirst && row < visibleLast)} onSelect={props.onSelect} />
        })}
        {last < rows && <div aria-hidden="true" style={{ gridColumn: "1 / -1", height: (rows - last) * viewport.stride - 8 }} />}
      </div>
      {!props.loading && !props.pending && !props.scenes.length && <div className="scene-browser-empty"><p>No matching scenes</p><Button variant="ghost" size="sm" onClick={props.onReset}>Clear filters</Button></div>}
    </div>
  </section>
})
