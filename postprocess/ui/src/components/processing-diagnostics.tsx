import { useEffect, useState } from "react"
import { CircleDollarSign, Clock3, Cpu, Workflow } from "lucide-react"
import { readJson } from "@/lib/video"

interface Diagnostics {
  local_processing_seconds: number | null; analysis_recording_span_seconds: number | null
  estimated_cost_usd: number | null; unpriced_attempts: number | null
  input_tokens: number | null; output_tokens: number | null; attempts: number; model: string | null; modes: string[]
  stages: { id: string; label: string; status: string; duration_seconds: number | null }[]
}
const duration = (value: number | null | undefined) => value == null ? "Not recorded" : value < 60 ? `${value.toFixed(1)}s` : `${Math.floor(value / 60)}m ${(value % 60).toFixed(0)}s`
const tokens = (value: number | null | undefined) => value == null ? "Not recorded" : value.toLocaleString()

export function ProcessingDiagnostics({ videoId }: { videoId: string }) {
  const [data, setData] = useState<Diagnostics | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    setData(null); setError("")
    readJson<Diagnostics>(`/api/videos/${encodeURIComponent(videoId)}/diagnostics`, controller.signal).then(setData)
      .catch(reason => { if (reason.name !== "AbortError") setError("Processing measurements unavailable.") })
    return () => controller.abort()
  }, [videoId])
  return <section className="processing-diagnostics" aria-label="Processing diagnostics">
    <header><h2><Workflow />Processing</h2><span>{data?.model || "Saved measurements"}</span></header>
    {error ? <p>{error}</p> : !data ? <p>Loading measurements...</p> : <>
      <div className="diagnostic-kpis">
        <article><Clock3 /><span>Local processing</span><strong>{duration(data.local_processing_seconds)}</strong></article>
        <article><Cpu /><span>API recording span</span><strong>{duration(data.analysis_recording_span_seconds)}</strong></article>
        <article><CircleDollarSign /><span>Estimated API cost</span><strong>{data.estimated_cost_usd == null ? "Not recorded" : `$${data.estimated_cost_usd.toFixed(4)}`}{Boolean(data.unpriced_attempts) && "+"}</strong></article>
      </div>
      <div className="stage-durations">{data.stages.length ? data.stages.map(stage => <div key={stage.id}><span>{stage.label}</span><strong>{duration(stage.duration_seconds)}</strong></div>) : <p>No saved stage timings.</p>}</div>
      <div className="token-metrics"><span>Input <strong>{tokens(data.input_tokens)}</strong></span><span>Output <strong>{tokens(data.output_tokens)}</strong></span><span>{data.attempts} recorded attempts</span></div>
      <p className="diagnostic-note">API span runs from the first to the last saved result; per-request latency and queue wait were not recorded. Cost is a saved estimate{data.unpriced_attempts ? `; ${data.unpriced_attempts} attempts are unpriced` : ""}.</p>
    </>}
  </section>
}
