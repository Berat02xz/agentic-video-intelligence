/** dashboard-01 chart block, with real per-scene face detections instead of demo traffic. */
import { useId, useState } from "react"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { formatTime, type Scene } from "@/lib/video"

const config = {
  matched: { label: "Matched", color: "var(--chart-1)" },
  unidentified: { label: "Unidentified", color: "var(--chart-2)" },
} satisfies ChartConfig

export function ChartAreaInteractive({ scenes, onSelect }: { scenes: Scene[]; onSelect: (scene: Scene) => void }) {
  const [range, setRange] = useState("all")
  const gradient = useId().replaceAll(":", "")
  const data = scenes.map((scene, index) => ({ index, time: scene.source.scene_start_time,
    matched: scene.source.faces.filter(face => face.character_id).length,
    unidentified: scene.source.faces.filter(face => !face.character_id).length }))
  const visible = range === "people" ? data.filter(item => item.matched + item.unidentified > 0) : data
  return <Card className="@container/card">
    <CardHeader><CardTitle>Faces across the video</CardTitle>
      <CardDescription>Saved detections per representative frame. Select a point to open its scene.</CardDescription>
      <CardAction><ToggleGroup type="single" variant="outline" size="sm" value={range} onValueChange={value => { if (value) setRange(value) }} aria-label="Chart scene range">
        <ToggleGroupItem value="all">All scenes</ToggleGroupItem><ToggleGroupItem value="people">With faces</ToggleGroupItem>
      </ToggleGroup></CardAction>
    </CardHeader>
    <CardContent className="px-2 pt-2 sm:px-6">
      <ChartContainer config={config} className="h-[260px] w-full" aria-label="Face detections by scene">
        <AreaChart accessibilityLayer data={visible} margin={{ left: -20, right: 8 }} onClick={event => {
          if (event.activeTooltipIndex === undefined || event.activeTooltipIndex === null) return
          const point = visible[Number(event.activeTooltipIndex)]
          if (point) onSelect(scenes[point.index])
        }}>
          <defs>
            <linearGradient id={`${gradient}-matched`} x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="var(--color-matched)" stopOpacity={.6} /><stop offset="95%" stopColor="var(--color-matched)" stopOpacity={.05} /></linearGradient>
            <linearGradient id={`${gradient}-unknown`} x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="var(--color-unidentified)" stopOpacity={.45} /><stop offset="95%" stopColor="var(--color-unidentified)" stopOpacity={.05} /></linearGradient>
          </defs>
          <CartesianGrid vertical={false} /><XAxis dataKey="time" tickLine={false} axisLine={false} tickMargin={8} minTickGap={32} tickFormatter={value => formatTime(Number(value))} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} />
          <ChartTooltip content={<ChartTooltipContent labelFormatter={value => formatTime(Number(value), true)} indicator="dot" />} />
          <Area dataKey="unidentified" type="stepAfter" fill={`url(#${gradient}-unknown)`} stroke="var(--color-unidentified)" stackId="faces" isAnimationActive={false} />
          <Area dataKey="matched" type="stepAfter" fill={`url(#${gradient}-matched)`} stroke="var(--color-matched)" stackId="faces" isAnimationActive={false} />
          <ChartLegend content={<ChartLegendContent />} />
        </AreaChart>
      </ChartContainer>
    </CardContent>
  </Card>
}

