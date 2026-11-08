import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react"
import { Activity, Braces, Film, Info, MapPin, MessageSquareText, Package, Type, Users } from "lucide-react"
import { Highlight } from "@/components/highlight"
import { SceneAvatars } from "@/components/scene-characters"
import { formatTime, sceneName, scenePeople, type Scene } from "@/lib/video"

interface Props { scene: Scene; query: string; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void }
function ContextCard({ title, icon: Icon, children, label, meta, className = "" }: {
  title: string; icon: ComponentType<{ className?: string }>; children: ReactNode; label?: string; meta?: ReactNode; className?: string
}) {
  return <section className={`context-card ${className}`} aria-label={label || title}><header><h2><Icon />{title}</h2>{meta}</header>{children}</section>
}

/** Context cards crossfade between scenes; supporting details only expand on hover/focus. */
export function SceneInfo({ scene, query, videoId, references, onCharacter }: Props) {
  const [shown, setShown] = useState(scene)
  const [changing, setChanging] = useState(false)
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
  const people = scenePeople(shown)
  const groups = [
    { label: "Setting", icon: MapPin, values: a?.setting ? [a.setting] : [] },
    { label: "Objects", icon: Package, values: a?.objects || [] },
    { label: "Actions", icon: Activity, values: a?.visible_actions || [] },
    { label: "Visible text", icon: Type, values: a?.visible_text || [] },
    { label: "Limitations", icon: Info, values: a?.limitations || [] },
  ]
  return <aside ref={stack} className="scene-info" aria-label="Current scene info" tabIndex={0} data-changing={changing}>
    <div className="context-stack-content" key={shown.source.scene_id}>
      <ContextCard title={sceneName(shown)} icon={Film} label="Scene summary" meta={<time>{formatTime(shown.source.scene_start_time)} - {formatTime(shown.source.scene_end_time)}</time>}>
        {a?.visual_summary && <p className="scene-info-summary"><Highlight text={a.visual_summary} query={query} /></p>}
      </ContextCard>
      {people.length > 0 && <ContextCard title="Characters" icon={Users} label="People evidence" meta={<span>{people.length}</span>}>
        <SceneAvatars scene={shown} videoId={videoId} references={references} onCharacter={onCharacter} />
        <div className="context-character-details">{people.map(person => <div key={person.key}><h3><Highlight text={person.characterId?.replace("character_", "Character ") || "Unidentified"} query={query} /></h3>
          {person.observation && <p><Highlight text={[person.observation.appearance, person.observation.facial_expression, person.observation.apparent_emotion, ...(person.observation.actions || [])].filter(Boolean).join(" ")} query={query} /></p>}
        </div>)}</div>
      </ContextCard>}
      {dialogue.length > 0 && <ContextCard title="Dialogue" icon={MessageSquareText} label="Scene dialogue" className="context-dialogue">
        <p><Highlight text={dialogue.map(segment => segment.text).join(" ")} query={query} /></p>
      </ContextCard>}
      <div className="scene-info-extra" aria-label="Additional scene details">
        {groups.filter(group => group.values.length).map(group => <ContextCard key={group.label} title={group.label} icon={group.icon}><p><Highlight text={group.values.join("; ")} query={query} /></p></ContextCard>)}
        <ContextCard title="Raw data" icon={Braces}><details className="scene-raw"><summary>Inspect scene JSON</summary><pre><Highlight text={JSON.stringify(shown, null, 2)} query={query} /></pre></details></ContextCard>
      </div>
    </div>
  </aside>
}
