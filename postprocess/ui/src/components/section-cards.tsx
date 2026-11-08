/** Compact statistics from the complete saved snapshot. */
import { Film, MessageSquareText, ScanFace, Users } from "lucide-react"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { characterIds, formatTime, type Scene } from "@/lib/video"

export function SectionCards({ scenes }: { scenes: Scene[] }) {
  const completed = scenes.filter(scene => scene.status === "completed").length
  const characters = new Set(scenes.flatMap(characterIds)).size
  const passages = new Set(scenes.flatMap(scene => scene.source.dialogue_context.map(item => item.segment_id))).size
  const faces = scenes.flatMap(scene => scene.source.faces)
  const matched = faces.filter(face => face.character_id).length
  const items = [
    { label: "Analyzed scenes", value: scenes.length, icon: Film, detail: `${completed}/${scenes.length} ready / ${formatTime(scenes.at(-1)?.source.scene_end_time || 0)}` },
    { label: "Characters", value: characters, icon: Users, detail: "Distinct anonymous character IDs" },
    { label: "Transcript passages", value: passages, icon: MessageSquareText, detail: "Unique passages across scenes" },
    { label: "Matched faces", value: faces.length ? `${Math.round(matched / faces.length * 100)}%` : "—", icon: ScanFace, detail: `${matched} of ${faces.length} saved detections` },
  ]
  return <div aria-label="Analysis statistics" className="overview-statistics">
    {items.map(item => <Card className="stat-card" key={item.label}>
      <CardHeader><CardDescription>{item.label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">{item.value}</CardTitle>
        <span className="stat-detail">{item.detail}</span>
        <CardAction><item.icon className="size-4 text-muted-foreground" /></CardAction>
      </CardHeader>
    </Card>)}
  </div>
}

