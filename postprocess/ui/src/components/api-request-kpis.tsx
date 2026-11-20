import { ArrowDownLeft, ArrowUpRight } from "lucide-react"
import type { ApiRequestStats } from "@/lib/video"

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 })
const count = new Intl.NumberFormat("en-US")

/** Compact live metrics; accessible names and hover titles explain the icon-only values. */
export function ApiRequestKpis({ metrics }: { metrics: ApiRequestStats }) {
  const cost = metrics.estimated_cost_usd == null ? "$—" : dollars.format(metrics.estimated_cost_usd)
  return <div className="api-request-kpis" role="group" aria-label="API request statistics">
    <span className="api-request-kpi" aria-label={metrics.requests_sent == null ? "Sent requests unavailable" : `${metrics.requests_sent} requests sent`} title="Scene requests sent this run; excludes cached scenes and internal network retries">
      <ArrowUpRight aria-hidden="true" /><span>{metrics.requests_sent == null ? "—" : count.format(metrics.requests_sent)}</span>
    </span>
    <span className="api-request-kpi" aria-label={metrics.responses_received == null ? "Received responses unavailable" : `${metrics.responses_received} responses received`} title="Responses received this run, including API error responses">
      <ArrowDownLeft aria-hidden="true" /><span>{metrics.responses_received == null ? "—" : count.format(metrics.responses_received)}</span>
    </span>
    <span className="api-request-cost" aria-label={metrics.estimated_cost_usd == null ? "Estimated cost unavailable" : `Estimated cost ${cost}`} title="Estimated cost of reported token usage this run; pending requests are not included">{cost}</span>
  </div>
}
