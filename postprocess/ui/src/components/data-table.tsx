/** Adapted dashboard-01 table: real character coverage, with sorting and scene navigation. */
import { useMemo, useState } from "react"
import { ArrowRight, ArrowUpDown, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { characterIds, formatTime, hasUnknown, mediaUrl, type Scene } from "@/lib/video"

export function DataTable({ scenes, videoId, references, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void
}) {
  const [sortByCount, setSortByCount] = useState(true)
  const rows = useMemo(() => {
    const ids = [...new Set(scenes.flatMap(characterIds))]
    if (scenes.some(hasUnknown)) ids.push("unknown")
    return ids.map(id => {
      const appearances = scenes.filter(scene => id === "unknown" ? hasUnknown(scene) : characterIds(scene).includes(id))
      return { id, count: appearances.length, first: appearances[0]?.source.scene_start_time || 0,
        coverage: Math.round(appearances.length / scenes.length * 100) }
    }).sort((a, b) => sortByCount ? b.count - a.count || a.id.localeCompare(b.id) : a.id.localeCompare(b.id))
  }, [scenes, sortByCount])
  return <Card className="gap-4">
    <CardHeader><CardTitle>Character coverage</CardTitle><CardDescription>Explore every scene containing a saved identity or an unidentified person.</CardDescription></CardHeader>
    <CardContent>
      <Table><TableHeader><TableRow>
        <TableHead>Character</TableHead><TableHead><Button variant="ghost" size="sm" className="-ml-3" onClick={() => setSortByCount(!sortByCount)} aria-label="Sort character coverage">Scenes<ArrowUpDown /></Button></TableHead>
        <TableHead className="hidden sm:table-cell">Coverage</TableHead><TableHead className="hidden md:table-cell">First seen</TableHead><TableHead className="w-20"><span className="sr-only">Actions</span></TableHead>
      </TableRow></TableHeader><TableBody>
        {rows.map(row => <TableRow key={row.id}>
          <TableCell><div className="flex items-center gap-3"><Avatar className="size-8 rounded-md"><AvatarImage src={mediaUrl(videoId, references.get(row.id))} alt="" className="object-cover" /><AvatarFallback className="rounded-md text-[10px]">{row.id === "unknown" ? <Users className="size-4" /> : row.id.split("_").at(-1)}</AvatarFallback></Avatar>
            <div className="grid gap-1"><span className="font-medium">{row.id === "unknown" ? "Unidentified" : row.id.replace("character_", "Character ")}</span><span className="text-xs text-muted-foreground">{row.id === "unknown" ? "Identity not assigned" : row.id}</span></div></div></TableCell>
          <TableCell><Badge variant="outline">{row.count}</Badge></TableCell>
          <TableCell className="hidden sm:table-cell"><div className="flex max-w-44 items-center gap-3"><Progress value={row.coverage} className="h-1.5" aria-label={`${row.id} scene coverage`} /><span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{row.coverage}%</span></div></TableCell>
          <TableCell className="hidden font-mono text-xs md:table-cell">{formatTime(row.first)}</TableCell>
          <TableCell><Button variant="ghost" size="sm" aria-label={`Explore ${row.id}`} onClick={() => onCharacter(row.id)}>Explore<ArrowRight /></Button></TableCell>
        </TableRow>)}
        {!rows.length && <TableRow><TableCell colSpan={5} className="h-24 text-center text-muted-foreground">No character detections in this snapshot.</TableCell></TableRow>}
      </TableBody></Table>
    </CardContent>
  </Card>
}

