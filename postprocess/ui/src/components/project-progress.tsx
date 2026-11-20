import { Check, Pause } from "lucide-react"
import { ThinkingOrb, type OrbState } from "thinking-orbs"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
export function ProjectActivity({ phase, complete, active = true, paused = false }: { phase: string; complete?: boolean; active?: boolean; paused?: boolean }) {
  const reduced = useReducedMotion()
  const states: Record<string, OrbState> = { search: "working", "search-tool": "searching", scenes: "searching", frames: "composing", faces: "connecting", audio: "listening", transcription: "listening", analysis: "solving", upload: "weaving" }
  return <span className="project-activity" data-phase={phase} data-complete={complete} aria-hidden="true">
    {complete ? <Check /> : !active ? <Pause /> : <ThinkingOrb state={states[phase] || "working"} size={20} theme="dark" paused={reduced || paused} />}
  </span>
}
export function ProjectProgress({ progress }: { progress: number | null }) {
  const value = progress == null ? null : Math.max(0, Math.min(1, progress))
  return <span className="sr-only" role="progressbar" aria-label="Current processing step" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={value == null ? undefined : Math.round(value * 100)} />
}
