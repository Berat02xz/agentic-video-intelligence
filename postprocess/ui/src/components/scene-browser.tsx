import { memo } from "react"
import { X } from "lucide-react"
import { FaceFrame } from "@/components/face-frame"
import { Highlight } from "@/components/highlight"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { characterIds, formatTime, sceneMatch, sceneName, type Scene } from "@/lib/video"

const SceneRow = memo(function SceneRow({ scene, videoId, active, query, onSelect }: {
  scene: Scene; videoId: string; active: boolean; query: string; onSelect: (scene: Scene) => void
}) {
  const match = sceneMatch(scene, query)
  return <Button variant="ghost" className="scene-row" data-scene-id={scene.source.scene_id}
    aria-label={`Select ${sceneName(scene)} at ${formatTime(scene.source.scene_start_time)}`} aria-pressed={active} onClick={() => onSelect(scene)}>
    <div className="scene-thumbnail"><AspectRatio ratio={16 / 9}><FaceFrame videoId={videoId} scene={scene} boxes={false} labels={false} /></AspectRatio><Badge className="scene-thumbnail-time">{formatTime(scene.source.scene_start_time)}</Badge></div>
    <div className="min-w-0"><div className="scene-row-heading"><span>{sceneName(scene)}</span><span>{(scene.source.scene_end_time - scene.source.scene_start_time).toFixed(1)}s</span></div>
      <p className="scene-row-summary"><Highlight text={scene.analysis?.visual_summary || "Analysis unavailable"} query={query} /></p>
      {match && match.label !== "Summary" && <p className="scene-row-match"><span>{match.label}</span><Highlight text={match.text} query={query} /></p>}
      {!query && <div className="scene-tags">{characterIds(scene).slice(0, 2).map(id => <Badge variant="secondary" key={id}>{id.replace("character_", "Character ")}</Badge>)}</div>}
    </div>
  </Button>
})

interface Props {
  scenes: Scene[]; total: number; videoId: string; activeId: string; loading: boolean
  query: string; character: string; scope: string; counts: [string, string, number][]
  onScope: (value: string) => void; onCharacter: (value: string) => void
  onSelect: (scene: Scene) => void; onReset: () => void
}
export function SceneBrowser(props: Props) {
  return <section className="scene-browser" aria-label="Scene browser">
    <div className="scene-filters">
      <Tabs value={props.scope} onValueChange={props.onScope}><TabsList className="w-full">{props.counts.map(([value, label, count]) => <TabsTrigger value={value} key={value} className="flex-1 px-1 text-xs">{label}<span className="text-[10px] text-muted-foreground">{count}</span></TabsTrigger>)}</TabsList></Tabs>
      {props.character && <Button size="xs" variant="secondary" onClick={() => props.onCharacter("")}>{props.character === "unknown" ? "Unidentified" : props.character.replace("character_", "Character ")}<X /></Button>}
    </div>
    <ScrollArea className="min-h-0 flex-1" viewportProps={{ tabIndex: 0, "aria-label": "Scrollable scenes" }}>
      <div className="scene-list">{props.loading ? Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="h-20" />) : props.scenes.map(scene => <SceneRow key={scene.source.scene_id} scene={scene} videoId={props.videoId} active={scene.source.scene_id === props.activeId} query={props.query} onSelect={props.onSelect} />)}</div>
      {!props.loading && !props.scenes.length && <div className="scene-browser-empty"><p>No matching scenes</p><Button variant="ghost" size="sm" onClick={props.onReset}>Clear filters</Button></div>}
    </ScrollArea>
    <div className="scene-browser-footer"><span>{props.scenes.length} / {props.total} scenes</span>{Boolean(props.query || props.character || props.scope !== "all") && <Button variant="ghost" size="xs" onClick={props.onReset}>Clear filters</Button>}</div>
  </section>
}
