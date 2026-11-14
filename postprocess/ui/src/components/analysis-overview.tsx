import { ProcessingDiagnostics } from "@/components/processing-diagnostics"
import { memo } from "react"
import { CharacterCoverage } from "@/components/character-coverage"
import { SectionCards } from "@/components/section-cards"
import type { Scene } from "@/lib/video"

export default memo(function AnalysisOverview({ scenes, videoId, references, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>
  onCharacter: (id: string) => void
}) {
  return <section className="analysis-content" aria-label="Video analysis overview">
    <SectionCards scenes={scenes} />
    <div className="analysis-grid"><ProcessingDiagnostics videoId={videoId} />
    <CharacterCoverage scenes={scenes} videoId={videoId} references={references} onCharacter={onCharacter} /></div>
  </section>
})

