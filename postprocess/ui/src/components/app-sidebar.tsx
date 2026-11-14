import { memo, useRef, useState } from "react"
import { BarChart3, Clapperboard, Settings2, Users } from "lucide-react"
import { Popover } from "radix-ui"
import { CharacterWeb } from "@/components/character-web"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { Scene } from "@/lib/video"

interface Props {
  view: string; characters: string[]; inspector: string; scenes: Scene[]; videoId: string; references: Map<string, string>
  onView: (view: string) => void; onCharacter: (id: string) => void
  onInspector: (panel: string, anchor?: HTMLElement) => void
}
export const AppSidebar = memo(function AppSidebar({ videoId, references, view, characters, inspector, scenes, onView, onCharacter, onInspector }: Props) {
  const [charactersOpen, setCharactersOpen] = useState(false)
  const characterPanel = useRef<HTMLDivElement>(null)
  return <aside className="floating-rail" aria-label="Workspace navigation">
    <nav className="floating-tools" aria-label="Workspace tools">
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={inspector === "scenes"} aria-label="Browse scenes" aria-pressed={inspector === "scenes"} onClick={event => onInspector(inspector === "scenes" ? "" : "scenes", event.currentTarget)}><Clapperboard /></Button></TooltipTrigger><TooltipContent side="right">Scenes</TooltipContent></Tooltip>
      <Popover.Root open={charactersOpen} onOpenChange={setCharactersOpen}>
        <Tooltip><TooltipTrigger asChild><Popover.Trigger asChild><Button variant="ghost" className="canvas-tool" data-active={charactersOpen || characters.length > 0} aria-label="Filter characters"><Users /></Button></Popover.Trigger></TooltipTrigger><TooltipContent side="right">Characters</TooltipContent></Tooltip>
        <Popover.Portal><Popover.Content ref={characterPanel} side="right" align="start" sideOffset={14} collisionPadding={18}
          className="character-menu" aria-label="Characters" data-character-web tabIndex={-1}
          onOpenAutoFocus={event => { event.preventDefault(); characterPanel.current?.focus() }}>
          <CharacterWeb scenes={scenes} videoId={videoId} references={references} selected={characters} onCharacter={onCharacter} />
        </Popover.Content></Popover.Portal>
      </Popover.Root>
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={view === "overview"} aria-label="Analysis overview" aria-pressed={view === "overview"} onClick={() => onView(view === "overview" ? "explorer" : "overview")}><BarChart3 /></Button></TooltipTrigger><TooltipContent side="right">Analysis overview</TooltipContent></Tooltip>
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={view === "settings"} aria-label="Settings" aria-pressed={view === "settings"} onClick={() => onView(view === "settings" ? "explorer" : "settings")}><Settings2 /></Button></TooltipTrigger><TooltipContent side="right">Settings</TooltipContent></Tooltip>
    </nav>
  </aside>
})
