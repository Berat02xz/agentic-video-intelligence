import { Fragment } from "react"
import type { AgentState } from "@/hooks/use-agent-search"
import { formatTime, sceneName, type Scene } from "@/lib/video"

/** React text nodes keep provider text inert; only known IDs become buttons. */
export function AgentAnswer({ state, scenes, onScene, onDismiss }: { state: AgentState; scenes: Map<string, Scene>; onScene: (id: string) => void; onDismiss: () => void }) {
  const result = state.result
  const text = state.error || result?.text || (state.phase === "scenes" ? "No matching scenes found." : "")
  const pill = (id: string, key: string | number) => {
    const scene = scenes.get(id)
    return scene ? <button key={key} type="button" className="agent-scene-pill" onClick={() => onScene(id)} aria-label={`Go to ${sceneName(scene)} at ${formatTime(scene.source.scene_start_time)}`}>
      {sceneName(scene)} <span>{formatTime(scene.source.scene_start_time)}</span></button> : id
  }
  return <div className="agent-response" data-kind={state.phase}>
    <div className="agent-response-heading"><span>{state.preview ? "Preview · " : ""}{state.phase === "error" ? "Search unavailable" : state.phase === "scenes" ? `${result?.scene_ids.length || 0} scenes found` : "Answer"}</span>
      <button type="button" onClick={onDismiss} aria-label="Dismiss agent response">Close</button></div>
    <div className="agent-response-body" tabIndex={0} role="region" aria-label="Agent response">
      <p>{text.split(/(\bscene_[A-Za-z0-9_-]+\b)/g).map((part, i) => <Fragment key={i}>{scenes.has(part) ? pill(part, i) : part}</Fragment>)}</p>
      {Boolean(result?.scene_ids.length) && <div className="agent-scene-references">{result!.scene_ids.filter(id => !text.includes(id)).map(id => pill(id, id))}</div>}
    </div>
  </div>
}
