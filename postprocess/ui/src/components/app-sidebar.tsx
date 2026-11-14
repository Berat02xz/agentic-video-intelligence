import { memo } from "react"
import { BarChart3, Clapperboard, Settings2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import type { WorkspacePanel } from "@/components/workspace-dock"

interface Props {
  view: string; panel: WorkspacePanel; characters: string[]
  onView: (view: string) => void; onPanel: (panel: WorkspacePanel) => void
}
export const AppSidebar = memo(function AppSidebar({ view, panel, characters, onView, onPanel }: Props) {
  const tools = [
    { id: "scenes", label: "Browse scenes", title: "Scenes", icon: Clapperboard },
    { id: "characters", label: "Filter characters", title: "Characters", icon: Users },
    { id: "overview", label: "Analysis overview", title: "Analysis overview", icon: BarChart3 },
  ] as const
  return <aside className="floating-rail" aria-label="Workspace navigation">
    <nav className="floating-tools" aria-label="Workspace tools">
      {tools.map(({ id, label, title, icon: Icon }) => <Tooltip key={id}><TooltipTrigger asChild>
        <Button variant="ghost" className="canvas-tool" data-active={panel === id} data-filtered={id === "characters" && characters.length > 0}
          aria-label={label} aria-pressed={panel === id} aria-expanded={panel === id} aria-controls="workspace-panel"
          onClick={() => onPanel(panel === id ? "" : id)}><Icon /></Button>
      </TooltipTrigger><TooltipContent side="top">{title}</TooltipContent></Tooltip>)}
      <Tooltip><TooltipTrigger asChild><Button variant="ghost" className="canvas-tool" data-active={view === "settings"} aria-label="Settings" aria-pressed={view === "settings"} onClick={() => onView(view === "settings" ? "explorer" : "settings")}><Settings2 /></Button></TooltipTrigger><TooltipContent side="top">Settings</TooltipContent></Tooltip>
    </nav>
  </aside>
})
