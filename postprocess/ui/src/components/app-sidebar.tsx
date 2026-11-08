import { BarChart3, Clapperboard, ScanFace, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { mediaUrl } from "@/lib/video"

interface Props {
  videoId: string; view: string; character: string; inspector: string
  counts: [string, number][]; references: Map<string, string>; total: number; unknown: number
  onView: (view: string) => void; onCharacter: (id: string) => void
  onInspector: (panel: string, anchor?: HTMLElement) => void
}
export function AppSidebar({ videoId, view, character, inspector, counts, references, total, unknown, onView, onCharacter, onInspector }: Props) {
  return <aside className="floating-rail" aria-label="Workspace navigation">
    <nav className="floating-tools" aria-label="Workspace tools">
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={inspector === "scenes"} aria-label="Browse scenes" aria-pressed={inspector === "scenes"} onClick={event => onInspector(inspector === "scenes" ? "" : "scenes", event.currentTarget)}><Clapperboard /></Button></TooltipTrigger><TooltipContent side="right">Scenes</TooltipContent></Tooltip>
      <DropdownMenu><Tooltip><TooltipTrigger asChild><DropdownMenuTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={Boolean(character)} aria-label="Filter characters"><Users /></Button></DropdownMenuTrigger></TooltipTrigger><TooltipContent side="right">Characters</TooltipContent></Tooltip>
        <DropdownMenuContent side="right" align="start" className="character-menu"><DropdownMenuLabel>Characters · {counts.length}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => onCharacter("")}><Users />All characters<span className="ml-auto text-muted-foreground">{total}</span></DropdownMenuItem><DropdownMenuSeparator />
          {counts.map(([id, count]) => <DropdownMenuItem key={id} onSelect={() => onCharacter(character === id ? "" : id)}>
            <Avatar className="size-8"><AvatarImage src={mediaUrl(videoId, references.get(id))} alt="" className="object-cover" /><AvatarFallback>{id.split("_").at(-1)}</AvatarFallback></Avatar>
            {id.replace("character_", "Character ")}<span className="ml-auto text-muted-foreground">{count}</span>
          </DropdownMenuItem>)}
          {unknown > 0 && <DropdownMenuItem onSelect={() => onCharacter("unknown")}><ScanFace />Unidentified<span className="ml-auto text-muted-foreground">{unknown}</span></DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={view === "overview"} aria-label="Analysis overview" aria-pressed={view === "overview"} onClick={() => onView(view === "overview" ? "explorer" : "overview")}><BarChart3 /></Button></TooltipTrigger><TooltipContent side="right">Analysis overview</TooltipContent></Tooltip>
    </nav>
  </aside>
}
