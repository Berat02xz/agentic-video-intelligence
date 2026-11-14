import { useEffect, useState } from "react"
import { CHART_COLORS, DonutChart } from "@/components/analysis-visuals"
import { readJson } from "@/lib/video"

interface Diagnostics {
  estimated_cost_usd: number | null; unpriced_attempts: number | null
  stages: { id: string; label: string; status: string; duration_seconds: number | null }[]
}
function duration(value: number) {
  const rounded = Math.round(value)
  if (rounded >= 3600) return `${Math.floor(rounded / 3600)}h ${Math.floor(rounded % 3600 / 60)}m`
  if (rounded >= 60) return `${Math.floor(rounded / 60)}m ${rounded % 60}s`
  return `${value < 10 ? Number(value.toFixed(1)) : rounded}s`
}

export function ProcessingDiagnostics({ videoId }: { videoId: string }) {
  const [data, setData] = useState<Diagnostics | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    setData(null); setError("")
    readJson<Diagnostics>(`/api/videos/${encodeURIComponent(videoId)}/diagnostics`, controller.signal).then(setData)
      .catch(reason => { if (reason.name !== "AbortError") setError("Processing times unavailable.") })
    return () => controller.abort()
  }, [videoId])
  const stages = (data?.stages || []).filter(stage => stage.duration_seconds != null && Number.isFinite(stage.duration_seconds) && stage.duration_seconds >= 0)
  const total = stages.reduce((sum, stage) => sum + stage.duration_seconds!, 0)
  const slices = stages.map((stage, index) => ({ label: stage.label, value: stage.duration_seconds!, color: CHART_COLORS[index % CHART_COLORS.length] }))
  return <section className="processing-diagnostics" aria-label="Processing diagnostics">
    <header><h2>Processing time</h2></header>
    {error ? <p className="analytics-empty">{error}</p> : !data ? <div className="analytics-chart-loading" aria-label="Loading processing times" /> : <>
      {stages.length ? <div className="processing-chart-layout">
        <DonutChart slices={slices} label={`Processing time by stage, ${duration(total)} total`} center={duration(total)} caption="total" />
        <table className="chart-legend"><caption className="sr-only">Processing time by stage</caption><thead className="sr-only"><tr><th scope="col">Stage</th><th scope="col">Time</th><th scope="col">Share</th></tr></thead><tbody>
          {stages.map((stage, index) => <tr key={stage.id}>
            <th scope="row"><span className="chart-key" style={{ background: slices[index].color }} aria-hidden="true" />{stage.label}</th>
            <td>{duration(stage.duration_seconds!)}</td><td>{total ? Math.round(stage.duration_seconds! / total * 100) : 0}%</td>
          </tr>)}
        </tbody></table>
      </div> : <p className="analytics-empty">No processing timings yet.</p>}
      {data.estimated_cost_usd != null && <div className="processing-cost"><span>API cost</span><strong>${data.estimated_cost_usd.toFixed(4)}{Boolean(data.unpriced_attempts) && "+"}</strong></div>}
    </>}
  </section>
}
