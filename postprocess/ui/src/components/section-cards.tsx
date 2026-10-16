/** dashboard-01 statistic cards; every value comes from the current saved snapshot. */
import { CheckCircle2, Film, MessageSquareText, ScanFace, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { characterIds, formatTime, type Scene } from "@/lib/video"

export function SectionCards({ scenes }: { scenes: Scene[] }) {
  const completed = scenes.filter(scene => scene.status === "completed").length
  const characters = new Set(scenes.flatMap(characterIds)).size
  const passages = new Set(scenes.flatMap(scene => scene.source.dialogue_context.map(item => item.segment_id))).size
  const faces = scenes.flatMap(scene => scene.source.faces)
  const matched = faces.filter(face => face.character_id).length
  const items = [
    { label: "Analyzed scenes", value: scenes.length, icon: Film, detail: `${formatTime(scenes.at(-1)?.source.scene_end_time || 0)} source duration`, badge: `${completed}/${scenes.length} ready` },
    { label: "Characters", value: characters, icon: Users, detail: "Distinct anonymous character IDs", badge: "Local identity" },
    { label: "Transcript passages", value: passages, icon: MessageSquareText, detail: "Unique passages across scenes", badge: "Speech" },
    { label: "Matched faces", value: faces.length ? `${Math.round(matched / faces.length * 100)}%` : "—", icon: ScanFace, detail: `${matched} of ${faces.length} saved detections`, badge: "Face matching" },
  ]
  return <div aria-label="Analysis statistics" className="grid grid-cols-2 gap-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs @5xl/main:grid-cols-4 dark:*:data-[slot=card]:bg-card">
    {items.map(item => <Card className="@container/card gap-4" key={item.label}>
      <CardHeader><CardDescription>{item.label}</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">{item.value}</CardTitle>
        <CardAction><item.icon className="size-4 text-muted-foreground" /></CardAction>
      </CardHeader>
      <CardFooter className="flex-col items-start gap-2 text-xs">
        <Badge variant="outline" className="text-[10px]">{item.label === "Analyzed scenes" && <CheckCircle2 />}{item.badge}</Badge>
        <span className="text-muted-foreground">{item.detail}</span>
      </CardFooter>
    </Card>)}
  </div>
}

