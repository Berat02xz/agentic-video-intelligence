import { memo, useEffect, useId, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react"
import { Activity, Braces, Film, Info, MapPin, MessageSquareText, Package, Pin, PinOff, Type, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Highlight } from "@/components/highlight"
import { ContextWords } from "@/components/context-words"
import { SceneAvatars } from "@/components/scene-characters"
import { formatTime, sceneName, scenePeople, type Scene } from "@/lib/video"

interface Props { scene: Scene; query: string; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void; onSearch: (word: string) => void }
function ContextCard({ title, icon: Icon, children, label, meta, className = "" }: {
  title: string; icon: ComponentType<{ className?: string }>; children: ReactNode; label?: string; meta?: ReactNode; className?: string
}) {
  return <section className={`context-card ${className}`} aria-label={label || title}><header><h2><Icon />{title}</h2>{meta}</header>{children}</section>
}

const RawSceneData = memo(function RawSceneData({ scene, query }: { scene: Scene; query: string }) {
  const [open, setOpen] = useState(false)
  const json = useMemo(() => JSON.stringify(scene, null, 2), [scene])
  return <details className="scene-raw" onToggle={event => setOpen(event.currentTarget.open)}><summary>Inspect scene JSON</summary>
    {open && <pre><Highlight text={json} query={query} /></pre>}
  </details>
})

/** Context cards crossfade between scenes; supporting details only expand on hover/focus. */
export const SceneInfo = memo(function SceneInfo({ scene, query, videoId, references, onCharacter, onSearch }: Props) {
  const [shown, setShown] = useState(scene)
  const [changing, setChanging] = useState(false)
  const [pinned, setPinned] = useState(false)
  const detailsId = useId()
  const current = useRef(scene)
  const stack = useRef<HTMLElement>(null)
  useEffect(() => {
    if (current.current === scene) { setChanging(false); return }
    if (current.current.source.scene_id === scene.source.scene_id || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      current.current = scene; setShown(scene); setChanging(false); if (stack.current) stack.current.scrollTop = 0; return
    }
    setChanging(true)
    const timer = setTimeout(() => { current.current = scene; setShown(scene); setChanging(false); if (stack.current) stack.current.scrollTop = 0 }, 100)
    return () => clearTimeout(timer)
  }, [scene])
  const a = shown.analysis
  const dialogue = shown.source.dialogue_context.filter(segment => segment.text.trim())
  const dialogueText = dialogue.map(segment => segment.text).join(" ")
  const summary = a?.visual_summary || ""
  const firstSentence = summary.match(/^.*?[.!?](?:\s|$)/)?.[0]?.trim()
  const brief = firstSentence && firstSentence.length <= 180 ? firstSentence : summary
  const summaryDetails = brief !== summary ? summary.slice(brief.length).trim() : summary.length > 180 ? summary : ""
  const people = scenePeople(shown)
  const groups = [
    { label: "Setting", icon: MapPin, values: a?.setting ? [a.setting] : [] },
    { label: "Objects", icon: Package, values: a?.objects || [] },
    { label: "Actions", icon: Activity, values: a?.visible_actions || [] },
    { label: "Visible text", icon: Type, values: a?.visible_text || [] },
    { label: "Limitations", icon: Info, values: a?.limitations || [] },
  ]
  return <aside ref={stack} className="scene-info" aria-label="Current scene info" tabIndex={0} data-changing={changing} data-pinned={pinned}>
    <div className="context-stack-content" key={shown.source.scene_id}>
      <ContextCard title={sceneName(shown)} icon={Film} label="Scene summary" className="context-scene" meta={<div className="context-meta">
        <time>{formatTime(shown.source.scene_start_time)} - {formatTime(shown.source.scene_end_time)}</time>
        <Button variant="ghost" size="icon-sm" className="context-pin" aria-label={pinned ? "Unpin scene details" : "Pin scene details"}
          title={pinned ? "Unpin details" : "Keep details open"} aria-pressed={pinned} aria-controls={detailsId} onClick={() => setPinned(!pinned)}>{pinned ? <PinOff /> : <Pin />}</Button>
      </div>}>
        {summary && <p className="scene-info-summary"><ContextWords text={brief} query={query} onSearch={onSearch} /></p>}
      </ContextCard>
      {people.length > 0 && <ContextCard title="Characters" icon={Users} label="People evidence" meta={<span>{people.length}</span>}>
        <SceneAvatars scene={shown} videoId={videoId} references={references} onCharacter={onCharacter} />
      </ContextCard>}
      {dialogue.length > 0 && <ContextCard title="Dialogue" icon={MessageSquareText} label="Scene dialogue" className="context-dialogue">
        <p><ContextWords text={dialogueText} query={query} onSearch={onSearch} /></p>
      </ContextCard>}
      <div id={detailsId} className="scene-info-extra" aria-label="Additional scene details">
        {summaryDetails && <ContextCard title="Scene details" icon={Info}><p><ContextWords text={summaryDetails} query={query} onSearch={onSearch} /></p></ContextCard>}
        {people.some(person => person.observation) && <ContextCard title="Character details" icon={Users}>
          <div className="context-character-details">{people.map(person => person.observation && <div key={person.key}>
            <h3><Highlight text={person.characterId?.replace("character_", "Character ") || "Unidentified"} query={query} /></h3>
            <p><ContextWords text={[person.observation.appearance, person.observation.facial_expression, person.observation.apparent_emotion, ...(person.observation.actions || [])].filter(Boolean).join(" ")} query={query} onSearch={onSearch} /></p>
          </div>)}</div>
        </ContextCard>}
        {dialogueText.length > 180 && <ContextCard title="Full dialogue" icon={MessageSquareText}><p><ContextWords text={dialogueText} query={query} onSearch={onSearch} /></p></ContextCard>}
        {groups.filter(group => group.values.length).map(group => <ContextCard key={group.label} title={group.label} icon={group.icon}><p><ContextWords text={group.values.join("; ")} query={query} onSearch={onSearch} /></p></ContextCard>)}
        <ContextCard title="Raw data" icon={Braces}><RawSceneData scene={shown} query={query} /></ContextCard>
      </div>
    </div>
  </aside>
})
