import { useMemo } from "react"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { DonutChart, MiniBars, sampleSeries } from "@/components/analysis-visuals"
import { characterIds, type Scene } from "@/lib/video"

export function SectionCards({ scenes }: { scenes: Scene[] }) {
  const metrics = useMemo(() => {
    const characters = new Map<string, number>(), passages = new Set<string>()
    let matched = 0, faces = 0
    for (const scene of scenes) {
      for (const id of characterIds(scene)) characters.set(id, (characters.get(id) || 0) + 1)
      for (const passage of scene.source.dialogue_context) passages.add(passage.segment_id)
      for (const face of scene.source.faces) { faces++; if (face.character_id) matched++ }
    }
    return { characters, passages: passages.size, matched, faces,
      durations: sampleSeries(scenes.map(scene => Math.max(0, scene.source.scene_end_time - scene.source.scene_start_time))),
      dialogue: sampleSeries(scenes.map(scene => scene.source.dialogue_context.length)) }
  }, [scenes])
  const items = [
    { label: "Scenes", value: scenes.length, chart: <MiniBars values={metrics.durations} label="Scene lengths across the video" /> },
    { label: "Characters", value: metrics.characters.size, chart: <MiniBars values={[...metrics.characters.values()].sort((a, b) => b - a)} label="Character appearances by scene" /> },
    { label: "Transcript passages", value: metrics.passages, chart: <MiniBars values={metrics.dialogue} label="Dialogue activity across the video" /> },
    { label: "Matched faces", value: metrics.faces ? `${Math.round(metrics.matched / metrics.faces * 100)}%` : "—",
      chart: <DonutChart label={`${metrics.matched} of ${metrics.faces} faces matched`} slices={[
        { label: "Matched", value: metrics.matched, color: "var(--primary)" },
        { label: "Unidentified", value: metrics.faces - metrics.matched, color: "#ffffff20" },
      ]} /> },
  ]
  return <div aria-label="Analysis statistics" className="overview-statistics">
    {items.map(item => <Card className="stat-card" key={item.label}><CardHeader>
      <div><CardDescription>{item.label}</CardDescription><CardTitle className="tabular-nums">{item.value}</CardTitle></div>
      <div className="stat-visual">{item.chart}</div>
    </CardHeader></Card>)}
  </div>
}
