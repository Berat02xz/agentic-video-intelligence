import { ChartAreaInteractive } from "@/components/chart-area-interactive"
import { DataTable } from "@/components/data-table"
import { SectionCards } from "@/components/section-cards"
import type { Scene } from "@/lib/video"

export default function AnalysisOverview({ scenes, videoId, references, onSelect, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>
  onSelect: (scene: Scene) => void; onCharacter: (id: string) => void
}) {
  return <section className="flex flex-col gap-6" aria-label="Video analysis overview">
    <SectionCards scenes={scenes} />
    <ChartAreaInteractive scenes={scenes} onSelect={onSelect} />
    <DataTable scenes={scenes} videoId={videoId} references={references} onCharacter={onCharacter} />
  </section>
}

