import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { characterWebModel, layoutCharacterWeb } from "@/lib/character-web"
import { scenePeople, type Scene, type ScenePerson } from "@/lib/video"
import { CharacterPortrait } from "@/components/scene-characters"

export function CharacterWeb({ scenes, videoId, references, selected, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>; selected: string[]; onCharacter: (id: string) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(450)
  const model = useMemo(() => characterWebModel(scenes), [scenes])
  const portraits = useMemo(() => {
    const result = new Map<string, { person: ScenePerson; scene: Scene }>()
    for (const scene of scenes) for (const person of scenePeople(scene)) {
      if (person.characterId && (!result.has(person.characterId) || (!result.get(person.characterId)?.person.face && person.face))) result.set(person.characterId, { person, scene })
    }
    return result
  }, [scenes])
  const layout = useMemo(() => layoutCharacterWeb(model, width), [model, width])
  useLayoutEffect(() => {
    const viewport = surface.current?.parentElement
    if (viewport) viewport.scrollTop = Math.max(0, (layout.height - viewport.clientHeight) / 2)
  }, [layout.height, width])
  useEffect(() => {
    const node = surface.current
    if (!node) return
    const measure = () => setWidth(Math.max(220, node.getBoundingClientRect().width))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return <div className="character-web">
    <header className="character-web-stats">
      <button aria-label={`Show all ${model.characters.length} characters`} onClick={() => onCharacter("")}>
        <span>Total characters</span><strong>{model.characters.length}</strong>
      </button>
      <button aria-label={`Filter unidentified characters, ${model.unidentified} appearances`} title="Unidentified appearances across scenes"
        aria-pressed={selected.includes("unknown")} disabled={!model.unidentified} onClick={() => onCharacter(selected.includes("unknown") ? "" : "unknown")}>
        <span>Unidentified</span><strong>{model.unidentified}</strong>
      </button>
    </header>
    <div className="character-web-scroll" tabIndex={0} role="region" aria-label="Character frequency web">
      <div ref={surface} className="character-web-surface" style={{ height: layout.height }}
        onPointerMove={event => {
          if (event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
          const rect = event.currentTarget.getBoundingClientRect()
          event.currentTarget.style.setProperty("--pointer-x", `${Math.max(-4, Math.min(4, (event.clientX - rect.left - rect.width / 2) * .02))}px`)
          event.currentTarget.style.setProperty("--pointer-y", `${Math.max(-4, Math.min(4, (event.clientY - rect.top - rect.height / 2) * .02))}px`)
        }} onPointerLeave={event => { event.currentTarget.style.setProperty("--pointer-x", "0px"); event.currentTarget.style.setProperty("--pointer-y", "0px") }}>
        {layout.nodes.map((node, index) => <div className="character-word-position" key={`${videoId}-${node.id}`} style={{ left: node.x, top: node.y, width: node.width, height: node.height }}>
          <button className="character-word" aria-label={`Filter ${node.label}, ${node.count} ${node.count === 1 ? "scene" : "scenes"}`}
            aria-pressed={selected.includes(node.id)} data-leader={index === 0} data-character={node.id}
            style={{ "--magnet-x": `${layout.width / 2 - node.x}px`, "--magnet-y": `${layout.height / 2 - node.y}px`, "--word-delay": `${Math.min(index, 12) * 28}ms` } as CSSProperties}
            onClick={() => onCharacter(selected.includes(node.id) ? "" : node.id)}>
            <span className="character-word-surface">
              {portraits.has(node.id) && <CharacterPortrait {...portraits.get(node.id)!} videoId={videoId} references={references} />}
              <small aria-hidden="true">{node.count}</small>
            </span>
          </button>
        </div>)}
        {!layout.nodes.length && <p className="character-web-empty">No identified characters yet</p>}
      </div>
    </div>
  </div>
}
