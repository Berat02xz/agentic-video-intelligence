import { useEffect, useRef, useState, type ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DockOutline } from "@/components/dock-outline"

export type WorkspacePanel = "scenes" | "characters" | "overview" | ""

/** One stable surface; only its transform changes while expanding. */
export function WorkspaceDock({ panel, onClose, header, timeline, children, joined = true }: {
  panel: WorkspacePanel; onClose: () => void; header: ReactNode; timeline: ReactNode
  children: (panel: Exclude<WorkspacePanel, "">) => ReactNode
  joined?: boolean
}) {
  const [retained, setRetained] = useState(panel)
  const content = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const expanded = Boolean(panel)
  const displayed = panel || retained
  const timelineVisible = !expanded || panel === "characters"
  useEffect(() => {
    if (panel) { setRetained(panel); return }
    // Retain content through exit, including browsers without discrete display transitions.
    const timer = setTimeout(() => setRetained(""), 440)
    return () => clearTimeout(timer)
  }, [panel])
  useEffect(() => {
    if (expanded) trigger.current = document.querySelector<HTMLButtonElement>('.canvas-tool[aria-controls="workspace-panel"][data-active="true"]')
    else if (content.current?.contains(document.activeElement)) trigger.current?.focus()
  }, [expanded, panel])
  return <div className="workspace-dock" data-expanded={expanded} data-panel={panel}>
    {header}
    <DockOutline joined={expanded || joined} />
    <div className="dock-surface">
      <div className="dock-content" id="workspace-panel" ref={content} inert={!expanded} aria-hidden={!expanded}
        role="region" aria-label={displayed === "scenes" ? "Scene inspector" : displayed === "characters" ? "Characters" : "Analysis panel"}>
        {displayed && children(displayed)}
      </div>
      {timeline && <div className="dock-timeline" inert={!timelineVisible} aria-hidden={!timelineVisible}>{timeline}</div>}
      {expanded && <Button size="icon-sm" variant="ghost" className="dock-collapse" aria-label="Collapse timeline panel" onClick={onClose}><ChevronDown /></Button>}
    </div>
  </div>
}
