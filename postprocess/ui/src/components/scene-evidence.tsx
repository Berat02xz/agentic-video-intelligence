import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatTime, sceneName, type Scene } from "@/lib/video"

function Panel({ value, children }: { value: string; children: ReactNode }) {
  return <TabsContent value={value} className="min-h-0 flex-1 overflow-hidden">
    <ScrollArea className="h-full"><div className="space-y-4 px-4 pb-4 text-sm leading-relaxed wrap-anywhere">{children}</div></ScrollArea>
  </TabsContent>
}
export function SceneEvidence({ scene }: { scene: Scene }) {
  const analysis = scene.analysis
  return <Card className="h-full min-h-0 gap-3 overflow-hidden py-4">
    <CardHeader className="gap-1 px-4"><CardTitle className="text-sm">{sceneName(scene)}</CardTitle>
      <CardDescription className="font-mono text-[11px]">{formatTime(scene.source.scene_start_time, true)} — {formatTime(scene.source.scene_end_time, true)}</CardDescription>
      {scene.status !== "completed" && <CardAction><Badge variant="destructive">{scene.status}</Badge></CardAction>}
    </CardHeader>
    <Tabs defaultValue="overview" className="min-h-0 flex-1 gap-3">
      <TabsList className="mx-4 shrink-0"><TabsTrigger value="overview">Overview</TabsTrigger><TabsTrigger value="people">People</TabsTrigger><TabsTrigger value="details">Details</TabsTrigger></TabsList>
      <Panel value="overview">
        <p className="visual-summary">{analysis?.visual_summary || "No completed visual analysis for this scene."}</p>
        {analysis?.setting && <p className="text-xs text-muted-foreground">{analysis.setting}</p>}
        <Separator /><div className="space-y-3"><h3 className="text-xs font-medium">Dialogue</h3>
          {scene.source.dialogue_context.length ? scene.source.dialogue_context.map(segment => <blockquote className="space-y-1 border-l-2 border-primary pl-3" key={segment.segment_id}>
            <p>{segment.text}</p><p className="font-mono text-[10px] text-muted-foreground">{formatTime(segment.start_time, true)} — {formatTime(segment.end_time, true)}</p>
          </blockquote>) : <p className="text-xs text-muted-foreground">No transcript assigned to this scene.</p>}
          {scene.source.dialogue_context.length > 0 && <p className="text-xs text-muted-foreground">Dialogue may extend beyond this scene. A visible person is not necessarily the speaker.</p>}
        </div>
      </Panel>
      <Panel value="people">
        {analysis?.characters?.length ? analysis.characters.map((person, index) => <div className="space-y-2 border-b pb-4 last:border-0" key={person.face_id || index}>
          <Badge variant="secondary">{person.character_id || "Unidentified person"}</Badge><p>{person.appearance}</p>
          {person.facial_expression && <p><span className="mr-2 text-xs text-muted-foreground">Expression</span>{person.facial_expression}</p>}
          {person.apparent_emotion && <p><span className="mr-2 text-xs text-muted-foreground">Apparent emotion</span>{person.apparent_emotion}</p>}
          {person.actions?.length > 0 && <p><span className="mr-2 text-xs text-muted-foreground">Actions</span>{person.actions.join("; ")}</p>}
        </div>) : <p className="text-xs text-muted-foreground">No individual character descriptions in this scene.</p>}
      </Panel>
      <Panel value="details">
        {scene.error && <p className="text-destructive">{scene.error}</p>}
        {analysis && ["objects", "visible_actions", "visible_text", "limitations"].map(key => {
          const value = analysis[key as "objects" | "visible_actions" | "visible_text" | "limitations"]
          return value?.length ? <div className="space-y-1" key={key}><h3 className="text-xs font-medium capitalize">{key.replaceAll("_", " ")}</h3><p>{value.join("; ")}</p></div> : null
        })}
        <Accordion type="multiple">
          <AccordionItem value="faces"><AccordionTrigger>Local face matches ({scene.source.faces.length})</AccordionTrigger><AccordionContent>
            <Table><TableHeader><TableRow><TableHead>Identity</TableHead><TableHead>Match</TableHead></TableRow></TableHeader><TableBody>
              {scene.source.faces.map(face => <TableRow key={face.face_id}><TableCell className="text-xs">{face.character_id || face.face_id}</TableCell>
                <TableCell className="text-xs text-muted-foreground">{face.match_status}{Number.isFinite(face.similarity) ? ` · ${face.similarity!.toFixed(3)}` : ""}{face.quality_reason ? ` · ${face.quality_reason}` : ""}</TableCell>
              </TableRow>)}
            </TableBody></Table>
          </AccordionContent></AccordionItem>
          <AccordionItem value="json"><AccordionTrigger>Raw scene JSON</AccordionTrigger><AccordionContent><pre className="overflow-x-auto rounded-md bg-muted p-3 text-[11px]">{JSON.stringify(scene, null, 2)}</pre></AccordionContent></AccordionItem>
        </Accordion>
      </Panel>
    </Tabs>
  </Card>
}

