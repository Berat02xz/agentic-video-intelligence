/** Adapted dashboard-01 table: real character coverage, with sorting and scene navigation. */
import { useMemo, useState } from "react"
import { ArrowRight, ArrowUpDown, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { characterIds, formatTime, hasUnknown, mediaUrl, type Scene } from "@/lib/video"

export function DataTable({ scenes, videoId, references, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void
}) {
  const [sortByCount, setSortByCount] = useState(true)
  const coverage = useMemo(() => {
    const appearances = new Map<string, { id: string; count: number; first: number }>()
    for (const scene of scenes) {
      const ids = characterIds(scene)
      if (hasUnknown(scene)) ids.push("unknown")
      for (const id of ids) {
        const row = appearances.get(id)
        if (row) row.count++
        else appearances.set(id, { id, count: 1, first: scene.source.scene_start_time })
      }
    }
    return [...appearances.values()].map(row => ({ ...row, coverage: Math.round(row.count / scenes.length * 100) }))
  }, [scenes])
  const rows = useMemo(() => [...coverage].sort((a, b) => sortByCount ? b.count - a.count || a.id.localeCompare(b.id) : a.id.localeCompare(b.id)), [coverage, sortByCount])
  return <Card className="analytics-characters">
    <CardHeader><CardTitle>Character coverage</CardTitle></CardHeader>
    <CardContent><div className="character-coverage-scroll" role="region" tabIndex={0} aria-label="Character coverage rows">
      <Table><TableHeader><TableRow>
        <TableHead>Character</TableHead><TableHead><Button variant="ghost" size="sm" className="-ml-3" onClick={() => setSortByCount(!sortByCount)} aria-label="Sort character coverage">Scenes<ArrowUpDown /></Button></TableHead>
        <TableHead className="hidden sm:table-cell">Coverage</TableHead><TableHead className="hidden md:table-cell">First seen</TableHead><TableHead className="w-20"><span className="sr-only">Actions</span></TableHead>
      </TableRow></TableHeader><TableBody>
        {rows.map(row => <TableRow key={row.id}>
          <TableCell><div className="flex items-center gap-3"><Avatar className="size-8 rounded-md"><AvatarImage src={mediaUrl(videoId, references.get(row.id))} alt="" className="object-cover" /><AvatarFallback className="rounded-md text-[10px]">{row.id === "unknown" ? <Users className="size-4" /> : row.id.split("_").at(-1)}</AvatarFallback></Avatar>
            <div className="grid gap-1"><span className="font-medium">{row.id === "unknown" ? "Unidentified" : row.id.replace("character_", "Character ")}</span></div></div></TableCell>
          <TableCell><Badge variant="outline">{row.count}</Badge></TableCell>
          <TableCell className="hidden sm:table-cell"><div className="flex max-w-44 items-center gap-3"><Progress value={row.coverage} className="h-1.5" aria-label={`${row.id} scene coverage`} /><span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{row.coverage}%</span></div></TableCell>
          <TableCell className="hidden font-mono text-xs md:table-cell">{formatTime(row.first)}</TableCell>
          <TableCell><Button variant="ghost" size="sm" aria-label={`Explore ${row.id}`} onClick={() => onCharacter(row.id)}>Explore<ArrowRight /></Button></TableCell>
        </TableRow>)}
        {!rows.length && <TableRow><TableCell colSpan={5} className="h-24 text-center text-muted-foreground">No character detections in this snapshot.</TableCell></TableRow>}
      </TableBody></Table>
    </div></CardContent>
  </Card>
}

