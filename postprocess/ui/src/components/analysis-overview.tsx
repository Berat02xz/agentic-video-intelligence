import { ProcessingDiagnostics } from "@/components/processing-diagnostics"
import { memo } from "react"
import { AgentRequestHistory } from "@/components/agent-request-history"
import { SectionCards } from "@/components/section-cards"
import type { Scene } from "@/lib/video"

export default memo(function AnalysisOverview({ scenes, videoId, historyRevision }: {
  scenes: Scene[]; videoId: string; historyRevision: number
}) {
  return <section className="analysis-content" aria-label="Video analysis overview">
    <SectionCards scenes={scenes} />
    <div className="analysis-grid"><ProcessingDiagnostics videoId={videoId} />
    <AgentRequestHistory videoId={videoId} refreshKey={String(historyRevision)} /></div>
  </section>
})

