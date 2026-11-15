import { useEffect, useId, useRef, useState } from "react"
import { readJson } from "@/lib/video"

interface RequestRow {
  request_id: string; created_at: string; question: string; status: string; seconds: number
  tool_calls: number; scenes_read: number; scenes_returned: number; estimated_cost_usd: number | null
  known_cost_usd: number; unpriced_calls: number
  model_calls: { round: number; model: string; seconds: number; input_tokens: number | null; output_tokens: number | null; estimated_cost_usd: number | null; status: string }[]
  tools: { tool: string; round: number; seconds: number; scenes_read: number; status: string }[]
}
interface History { requests: RequestRow[]; total: number; next_offset: number | null }
const cost = (value: number | null) => typeof value !== "number" || !Number.isFinite(value) ? "Unrecorded" : `$${value.toFixed(6)}`
const duration = (value: number, digits = 2) => typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(digits)}s` : "Unrecorded"
function historyPage(value: History): History {
  if (!value || !Array.isArray(value.requests) || typeof value.total !== "number") {
    throw new Error("The server did not return request history. Restart the Python viewer and refresh.")
  }
  return { ...value, next_offset: value.next_offset ?? null, requests: value.requests.filter(row => row && typeof row.request_id === "string" && typeof row.question === "string").map(row => ({
    ...row, model_calls: Array.isArray(row.model_calls) ? row.model_calls : [], tools: Array.isArray(row.tools) ? row.tools : [],
  })) }
}

export function AgentRequestHistory({ videoId, refreshKey = "", compact = false }: { videoId: string; refreshKey?: string; compact?: boolean }) {
  const captionId = useId()
  const [history, setHistory] = useState<History | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => {
    const refresh = () => setRevision(value => value + 1)
    const visible = () => { if (document.visibilityState === "visible") refresh() }
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", visible)
    return () => { window.removeEventListener("focus", refresh); document.removeEventListener("visibilitychange", visible) }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    pending.current?.abort(); pending.current = controller
    setHistory(null); setError(""); setBusy(true)
    readJson<History>(`/api/videos/${encodeURIComponent(videoId)}/search-history`, controller.signal).then(value => {
      if (!controller.signal.aborted) setHistory(historyPage(value))
    }).catch(reason => { if (!controller.signal.aborted) setError(reason.message || "Request history unavailable.") })
      .finally(() => { if (!controller.signal.aborted) setBusy(false) })
    return () => { controller.abort(); pending.current?.abort() }
  }, [videoId, refreshKey, revision])
  const more = async () => {
    if (history?.next_offset == null || busy) return
    const controller = new AbortController()
    pending.current = controller; setBusy(true); setError("")
    try {
      const value = historyPage(await readJson<History>(`/api/videos/${encodeURIComponent(videoId)}/search-history?offset=${history.next_offset}`, controller.signal))
      if (!controller.signal.aborted) setHistory(previous => previous ? { ...value, requests: [...previous.requests, ...value.requests] } : value)
    } catch { if (!controller.signal.aborted) setError("Could not load older requests.") }
    finally { if (!controller.signal.aborted) setBusy(false) }
  }
  return <section className="agent-request-history" data-compact={compact} aria-label="Agent request history">
    <header><h2 id={captionId}>Agent requests</h2><button type="button" disabled={busy} onClick={() => setRevision(value => value + 1)}>Refresh</button></header>
    <p className="request-history-note">{history ? `${history.total} request${history.total === 1 ? "" : "s"} · ` : ""}Top 10 matches · USD estimates</p>
    {error && <p role="status" className="analytics-empty">{error}</p>}
    {!history ? <p className="analytics-empty">{busy ? "Loading requests…" : "History unavailable."}</p> : !history.requests.length ? <p className="analytics-empty">No agent requests recorded yet.</p> : <>
      <div className="request-history-scroll" role="region" aria-labelledby={captionId} tabIndex={0}>
        <table className="request-history-table"><caption className="sr-only">Per-project agent request measurements</caption>
          <thead><tr><th scope="col">Request</th><th scope="col">Time</th><th scope="col">Tools</th><th scope="col">Scenes read</th><th scope="col">Returned</th><th scope="col">Est. USD</th></tr></thead>
          <tbody>{history.requests.map(row => <tr key={row.request_id}>
            <th scope="row"><details><summary>{row.question}</summary><div className="request-breakdown">
              <p>{row.status} · {row.model_calls.length} model calls</p>
              <ul>{row.model_calls.map(call => <li key={call.round}>Round {call.round}: {duration(call.seconds)} · {call.input_tokens ?? "?"} in / {call.output_tokens ?? "?"} out · {cost(call.estimated_cost_usd)}</li>)}</ul>
              <ul>{row.tools.map((tool, index) => <li key={index}>{tool.tool}: {duration(tool.seconds, 3)} · {tool.scenes_read} scenes · {tool.status}</li>)}</ul>
              {row.unpriced_calls > 0 && <p>Known usage: {cost(row.known_cost_usd)}; {row.unpriced_calls} calls have no price or usage record.</p>}
            </div></details><time dateTime={row.created_at}>{new Date(row.created_at).toLocaleString()}</time><span className="request-status">{row.status}</span></th>
            <td data-label="Time">{duration(row.seconds)}</td><td data-label="Tools">{row.tool_calls ?? "Unrecorded"}</td><td data-label="Scenes read">{row.scenes_read ?? "Unrecorded"}</td><td data-label="Returned">{row.scenes_returned ?? "Unrecorded"}</td><td data-label="Est. USD">{cost(row.estimated_cost_usd)}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {history.next_offset != null && <button type="button" className="settings-text-button" disabled={busy} onClick={() => void more()}>{busy ? "Loading…" : "Load older requests"}</button>}
    </>}
  </section>
}
