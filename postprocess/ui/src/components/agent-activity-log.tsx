import { Check, ChevronDown, Circle, Wrench } from "lucide-react"
import type { AgentEvent } from "@/hooks/use-agent-search"

export function AgentActivityLog({ events, active }: { events: AgentEvent[]; active: boolean }) {
  // Pair start/result events and show only the latest step, replacing earlier logs.
  const rows = events.filter(event => event.phase !== "tool_result").slice(-1)
  return <ol className="agent-activity-log" role="list" aria-label="Agent activity history">
    {rows.map((event, index) => {
      const result = event.phase === "tool" ? events.find(item => item.phase === "tool_result" && item.call_id === event.call_id) : undefined
      const finished = Boolean(result) || !active || event !== events.at(-1)
      return <li key={index} data-error={result?.error || undefined}>
        <span className="agent-event-icon" aria-hidden="true">{event.phase === "tool" ? <Wrench /> : finished ? <Check /> : <Circle />}</span>
        <div><div className="agent-event-title"><span>{event.label}</span><time>{event.seconds.toFixed(1)}s</time></div>
          {event.tool ? <details className="agent-tool-detail"><summary><code>{event.tool}</code><ChevronDown aria-hidden="true" /></summary>
            <pre>{JSON.stringify(event.arguments ?? {}, null, 2)}</pre></details> : null}
          {result && <p className="agent-event-result">{result.label}{result.characters != null ? ` · ${result.characters.toLocaleString()} characters` : ""}</p>}
        </div>
      </li>
    })}
  </ol>
}
