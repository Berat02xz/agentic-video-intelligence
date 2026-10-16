import { memo, type RefObject } from "react"
import { Crosshair, Search, X } from "lucide-react"
import { FaceFrame } from "@/components/face-frame"
import { AspectRatio } from "@/components/ui/aspect-ratio"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import { characterIds, formatTime, hasUnknown, sceneName, type Scene } from "@/lib/video"

const SceneRow = memo(function SceneRow({ scene, videoId, active, boxes, compact, onSelect }: {
  scene: Scene; videoId: string; active: boolean; boxes: boolean; compact: boolean; onSelect: (scene: Scene) => void
}) {
  return <Button variant="ghost" className={cn("grid h-auto w-full grid-cols-[108px_minmax(0,1fr)] items-center gap-3 whitespace-normal rounded-lg border border-transparent p-3 text-left",
    active && "border-border bg-muted/70 shadow-xs", compact && "grid-cols-[80px_minmax(0,1fr)] p-2")}
    data-scene-id={scene.source.scene_id} aria-label={`Select ${sceneName(scene)} at ${formatTime(scene.source.scene_start_time)}`}
    aria-pressed={active} onClick={() => onSelect(scene)}>
    <div className="relative overflow-hidden rounded-md"><AspectRatio ratio={16 / 9}>
      <FaceFrame videoId={videoId} scene={scene} boxes={boxes} labels={false} />
    </AspectRatio><Badge className="absolute right-1 bottom-1 rounded-sm bg-black/75 px-1 font-mono text-[9px] text-white">{formatTime(scene.source.scene_start_time)}</Badge></div>
    <div className="min-w-0"><div className="flex items-center justify-between gap-2"><span className="text-xs font-medium">{sceneName(scene)}</span><span className="text-[11px] font-normal text-muted-foreground">{(scene.source.scene_end_time - scene.source.scene_start_time).toFixed(1)}s</span></div>
      <p className={cn("mt-1 line-clamp-2 text-xs leading-relaxed font-normal text-muted-foreground", compact && "line-clamp-1")}>{scene.analysis?.visual_summary || "Analysis unavailable"}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">{characterIds(scene).slice(0, 2).map(id => <Badge variant="secondary" className="rounded-sm px-1.5 text-[9px]" key={id}>{id.replace("character_", "Character ")}</Badge>)}
        {hasUnknown(scene) && <Badge variant="outline" className="rounded-sm px-1.5 text-[9px] font-normal">Unidentified</Badge>}
        {scene.source.dialogue_context.length > 0 && <Badge variant="outline" className="rounded-sm px-1.5 text-[9px] font-normal">Dialogue</Badge>}</div>
    </div>
  </Button>
})

interface Props {
  scenes: Scene[]; total: number; videoId: string; activeId: string; loading: boolean
  query: string; character: string; scope: string; filtered: boolean
  counts: [string, string, number][]; boxes: boolean; compact: boolean; scrollSync: boolean
  list: RefObject<HTMLDivElement | null>; search: RefObject<HTMLInputElement | null>
  onQuery: (value: string) => void; onScope: (value: string) => void; onCharacter: (value: string) => void
  onScrollSync: (value: boolean) => void; onScroll: () => void; onGesture: () => void
  onSelect: (scene: Scene) => void; onShowCurrent: () => void; onReset: () => void
}
export function SceneBrowser(props: Props) {
  return <Card className="min-h-0 gap-0 overflow-hidden py-0" aria-label="Scene browser">
    <CardHeader className="gap-1 px-4 py-3 @4xl/main:py-4"><CardTitle className="flex items-center gap-2 text-sm">Scenes<Badge variant="secondary">{props.scenes.length}</Badge></CardTitle>
      <CardDescription className="hidden text-xs @4xl/main:block">Find a moment. Select it to seek the video.</CardDescription>
      <CardAction><Tooltip><TooltipTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Show current scene in list" disabled={!props.activeId} onClick={props.onShowCurrent}><Crosshair /></Button></TooltipTrigger><TooltipContent>Show current scene in list</TooltipContent></Tooltip></CardAction>
    </CardHeader>
    <div className="space-y-2 border-b px-4 pb-3 @4xl/main:space-y-3 @4xl/main:pb-4">
      <InputGroup><InputGroupAddon><Search /></InputGroupAddon><InputGroupInput ref={props.search} type="search" value={props.query} onChange={event => props.onQuery(event.target.value)} placeholder="Search scenes or dialogue…" aria-label="Search scenes or dialogue" /></InputGroup>
      <Tabs value={props.scope} onValueChange={props.onScope}><TabsList className="w-full">{props.counts.map(([value, label, count]) => <TabsTrigger value={value} key={value} className="flex-1 px-1 text-xs">{label}<span className="hidden text-[10px] text-muted-foreground @sm/main:inline">{count}</span></TabsTrigger>)}</TabsList></Tabs>
      <div className="flex min-h-6 items-center gap-2"><Switch id="scroll-sync" aria-label="Preview scenes while scrolling" checked={props.scrollSync} onCheckedChange={props.onScrollSync} /><Label htmlFor="scroll-sync" className="text-xs font-normal text-muted-foreground">Preview on scroll</Label>
        {props.filtered && <Button variant="ghost" size="xs" className="ml-auto" onClick={props.onReset}><X />Reset</Button>}</div>
      {props.character && <Button size="xs" variant="secondary" onClick={() => props.onCharacter("")}>{props.character === "unknown" ? "Unidentified people" : props.character.replace("character_", "Character ")}<X /></Button>}
    </div>
    <ScrollArea className="min-h-0 flex-1" viewportProps={{ ref: props.list, onScroll: props.onScroll, onWheel: props.onGesture, onPointerDown: props.onGesture, onKeyDown: props.onGesture, tabIndex: 0, "aria-label": "Scrollable scenes" }}>
      <div className="space-y-1 p-2">{props.loading ? Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-24" />) : props.scenes.map(scene => <SceneRow key={scene.source.scene_id} scene={scene} videoId={props.videoId} active={scene.source.scene_id === props.activeId} boxes={props.boxes} compact={props.compact} onSelect={props.onSelect} />)}</div>
      {!props.loading && !props.scenes.length && <Empty className="py-10"><EmptyHeader><EmptyMedia variant="icon"><Search /></EmptyMedia><EmptyTitle>No matching scenes</EmptyTitle><EmptyDescription>Try another search or character.</EmptyDescription></EmptyHeader><Button variant="outline" size="sm" onClick={props.onReset}>Clear filters</Button></Empty>}
    </ScrollArea>
    <div className="hidden justify-between border-t px-4 py-3 text-[11px] text-muted-foreground @4xl/main:flex"><span>{props.scenes.length} of {props.total} scenes</span><span>Press / to search</span></div>
  </Card>
}
