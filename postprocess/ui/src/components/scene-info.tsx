import { memo, useEffect, useId, useMemo, useRef, useState, type ComponentType, type ReactNode } from "react"
import { Activity, Braces, Film, Info, MapPin, MessageSquareText, Package, Pin, PinOff, Type, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Highlight } from "@/components/highlight"
import { ContextWords } from "@/components/context-words"
import { SceneAvatars } from "@/components/scene-characters"
import { scenePeople, type Scene } from "@/lib/video"

interface Props { scene: Scene; query: string; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void; onSearch: (word: string) => void; showRawJson?: boolean }
function ContextDetail({ title, icon: Icon, children, label }: {
  title: string; icon: ComponentType<{ className?: string }>; children: ReactNode; label?: string
}) {
  return <article className="context-detail" aria-label={label || title}><h2><Icon aria-hidden="true" />{title}</h2>{children}</article>
}

const RawSceneData = memo(function RawSceneData({ scene, query }: { scene: Scene; query: string }) {
  const [open, setOpen] = useState(false)
  const json = useMemo(() => open ? JSON.stringify(scene, null, 2) : "", [open, scene])
  return <details className="scene-raw" onToggle={event => setOpen(event.currentTarget.open)}><summary>Inspect scene JSON</summary>
    {open && <pre><Highlight text={json} query={query} /></pre>}
  </details>
})

/** Dialogue leads a compact island; all evidence stays available on hover, focus or tap. */
export const SceneInfo = memo(function SceneInfo({ scene, query, videoId, references, onCharacter, onSearch, showRawJson = false }: Props) {
  const [shown, setShown] = useState(scene)
  const [changing, setChanging] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [opened, setOpened] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const expanded = pinned || (!dismissed && (hovered || focused || opened))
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
  const people = scenePeople(shown)
  const groups = [
    { label: "Setting", icon: MapPin, values: a?.setting ? [a.setting] : [] },
    { label: "Subjects", icon: Users, values: a?.subjects || [] },
    { label: "Dialogue summary", icon: MessageSquareText, values: a?.dialogue_summary ? [a.dialogue_summary] : [] },
    { label: "Objects", icon: Package, values: a?.objects || [] },
    { label: "Actions", icon: Activity, values: a?.visible_actions || [] },
    { label: "Visible text", icon: Type, values: a?.visible_text || [] },
    { label: "Limitations", icon: Info, values: a?.limitations || [] },
  ]
  return <aside ref={stack} className="scene-info" aria-label="Current scene info" tabIndex={0} data-changing={changing} data-pinned={pinned} data-expanded={expanded}
    onPointerEnter={event => { if (event.pointerType === "mouse") { setHovered(true); setDismissed(false) } }}
    onPointerLeave={() => setHovered(false)}
    onFocusCapture={() => { setFocused(true); setDismissed(false) }}
    onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setFocused(false); setOpened(false) } }}
    onKeyDown={event => { if (event.key === "Escape" && expanded) { event.stopPropagation(); stack.current?.focus({ preventScroll: true }); setPinned(false); setOpened(false); setDismissed(true) } }}>
    <div className="context-stack-content">
      <div className="context-island-bar">
        {people.length > 0 && <SceneAvatars scene={shown} videoId={videoId} references={references} onCharacter={onCharacter} />}
        <div className="context-island-data">
        <button type="button" className="context-kind" aria-label="Expand scene details" title={dialogueText ? "Dialogue" : "Scene details"} aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => { setOpened(true); setDismissed(false) }}>{dialogueText ? <MessageSquareText /> : <Film />}</button>
        <section className="context-primary" aria-label={dialogueText ? "Scene dialogue" : "Scene summary"}>
          <p><ContextWords text={dialogueText || summary || "No scene details available"} query={query} onSearch={onSearch} /></p>
        </section>
        </div>
        <div className="context-island-actions">
          <Button variant="ghost" size="icon-sm" className="context-pin" aria-label={pinned ? "Unpin scene details" : "Pin scene details"}
            title={pinned ? "Unpin details" : "Keep details open"} aria-pressed={pinned} aria-controls={detailsId} onClick={() => { setPinned(!pinned); setDismissed(false) }}>{pinned ? <PinOff /> : <Pin />}</Button>
        </div>
      </div>
      <div id={detailsId} className="context-reveal" inert={!expanded} aria-hidden={!expanded}>
      <div className="context-reveal-clip">
      <div className="scene-info-extra" aria-label="Additional scene details">
        {dialogueText && summary && <ContextDetail title="Scene details" icon={Film} label="Scene summary"><p><ContextWords text={summary} query={query} onSearch={onSearch} /></p></ContextDetail>}
        {people.some(person => person.observation) && <ContextDetail title="Character details" icon={Users}>
          <div className="context-character-details">{people.map(person => person.observation && <div key={person.key}>
            <h3><Highlight text={person.characterId?.replace("character_", "Character ") || "Unidentified"} query={query} /></h3>
            <p><ContextWords text={[person.observation.appearance, person.observation.facial_expression, person.observation.apparent_emotion, ...(person.observation.actions || [])].filter(Boolean).join(" ")} query={query} onSearch={onSearch} /></p>
          </div>)}</div>
        </ContextDetail>}
        {groups.filter(group => group.values.length).map(group => <ContextDetail key={group.label} title={group.label} icon={group.icon}><p><ContextWords text={group.values.join("; ")} query={query} onSearch={onSearch} /></p></ContextDetail>)}
        {showRawJson && <ContextDetail title="Raw data" icon={Braces}><RawSceneData scene={shown} query={query} /></ContextDetail>}
      </div>
      </div>
      </div>
    </div>
  </aside>
})
