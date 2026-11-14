import { memo } from "react"
import { X } from "lucide-react"
import { SceneThumbnail } from "@/components/scene-thumbnail"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatTime, sceneName, type Scene } from "@/lib/video"

const SceneRow = memo(function SceneRow({ scene, videoId, active, eager, onSelect }: {
  scene: Scene; videoId: string; active: boolean; eager: boolean; onSelect: (scene: Scene) => void
}) {
  return <Button variant="ghost" className="scene-row" data-scene-id={scene.source.scene_id}
    aria-label={`Select ${sceneName(scene)} at ${formatTime(scene.source.scene_start_time)}`} aria-pressed={active} onClick={() => onSelect(scene)}>
    <SceneThumbnail scene={scene} videoId={videoId} eager={eager} labelled />
  </Button>
})

interface Props {
  scenes: Scene[]; total: number; videoId: string; activeId: string; loading: boolean
  query: string; characters: string[]; scope: string; counts: [string, string, number][]
  onScope: (value: string) => void; onCharacter: (value: string) => void
  onSelect: (scene: Scene) => void; onReset: () => void
}
export function SceneBrowser(props: Props) {
  return <section className="scene-browser" aria-label="Scene browser">
    <div className="scene-filters">
      <Tabs value={props.scope} onValueChange={props.onScope}><TabsList className="w-full">{props.counts.map(([value, label, count]) => <TabsTrigger value={value} key={value} className="flex-1 px-1 text-xs">{label}<span className="text-[10px] text-muted-foreground">{count}</span></TabsTrigger>)}</TabsList></Tabs>
      {props.characters.length > 0 && <Button size="xs" variant="secondary" aria-label="Clear character filter" onClick={() => props.onCharacter("")}>{props.characters.length > 1 ? `${props.characters.length} characters` : props.characters[0] === "unknown" ? "Unidentified" : props.characters[0].replace("character_", "Character ")}<X /></Button>}
    </div>
    <div className="scene-scroll" tabIndex={0} role="region" aria-label="Scrollable scenes">
      <div className="scene-list">{props.loading ? Array.from({ length: 5 }, (_, index) => <Skeleton key={index} className="scene-frame-skeleton" />) : props.scenes.map(scene => <SceneRow key={scene.source.scene_id} scene={scene} videoId={props.videoId} active={scene.source.scene_id === props.activeId} eager={Boolean(props.query.trim())} onSelect={props.onSelect} />)}</div>
      {!props.loading && !props.scenes.length && <div className="scene-browser-empty"><p>No matching scenes</p><Button variant="ghost" size="sm" onClick={props.onReset}>Clear filters</Button></div>}
    </div>
  </section>
}
