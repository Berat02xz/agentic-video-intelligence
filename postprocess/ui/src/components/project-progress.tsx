import { Check } from "lucide-react"
import type { CSSProperties } from "react"
export function ProjectActivity({ phase, complete }: { phase: string; complete?: boolean }) {
  return <span className="project-activity" data-phase={phase} data-complete={complete} aria-hidden="true">
    {complete ? <Check /> : <span className="project-activity-bars">{Array.from({ length: 5 }, (_, index) => <i key={index} style={{ "--bar-index": index } as CSSProperties} />)}</span>}
  </span>
}
export function ProjectProgressTrack({ progress, active }: { progress: number | null; active: boolean }) {
  const value = progress == null ? null : Math.max(0, Math.min(1, progress))
  return <span className="project-progress-track" role="progressbar" aria-label="Current processing step" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={value == null ? undefined : Math.round(value * 100)} data-indeterminate={value == null && active}>
    <span style={{ width: value == null ? active ? "32%" : "0%" : `${value * 100}%` }} />
  </span>
}
