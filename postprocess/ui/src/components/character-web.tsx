import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { useCharacterWeb } from "@/hooks/use-character-web"
import { type Scene } from "@/lib/video"
import { CharacterPortrait } from "@/components/scene-characters"

export const CharacterWeb = memo(function CharacterWeb({ scenes, videoId, references, selected, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>; selected: string[]; onCharacter: (id: string) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const { data, layout, pending } = useCharacterWeb(scenes, width)
  const model = data?.model
  useLayoutEffect(() => {
    const viewport = surface.current?.parentElement
    if (viewport && layout) viewport.scrollTop = Math.max(0, (layout.height - viewport.clientHeight) / 2)
  }, [layout?.height, width])
  useEffect(() => {
    const node = surface.current
    if (!node) return
    const measure = (entries?: ResizeObserverEntry[]) => setWidth(Math.max(220, Math.round(entries?.[0]?.contentRect.width ?? node.clientWidth)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return <div className="character-web" aria-busy={pending}>
    <header className="character-web-stats">
      <button aria-label={`Show all ${model?.characters.length || 0} characters`} onClick={() => onCharacter("")}>
        <span>Total characters</span><strong>{model?.characters.length ?? "—"}</strong>
      </button>
      <button aria-label={`Filter unidentified characters, ${model?.unidentified || 0} appearances`} title="Unidentified appearances across scenes"
        aria-pressed={selected.includes("unknown")} disabled={!model?.unidentified} onClick={() => onCharacter(selected.includes("unknown") ? "" : "unknown")}>
        <span>Unidentified</span><strong>{model?.unidentified ?? "—"}</strong>
      </button>
    </header>
    <div className="character-web-scroll" tabIndex={0} role="region" aria-label="Character frequency web">
      <div ref={surface} className="character-web-surface" style={{ height: layout?.height || 300 }}>
        {layout?.nodes.map((node, index) => <div className="character-word-position" key={`${videoId}-${node.id}`} style={{ left: node.x - node.width / 2, top: node.y - node.height / 2, width: node.width, height: node.height, "--character-delay": `${1580 * index / Math.max(1, layout.nodes.length - 1)}ms` } as CSSProperties}>
          <button className="character-word" aria-label={`Filter ${node.label}, ${node.count} ${node.count === 1 ? "scene" : "scenes"}`}
            aria-pressed={selected.includes(node.id)} data-leader={index === 0} data-character={node.id}
            onClick={() => onCharacter(selected.includes(node.id) ? "" : node.id)}>
            <span className="character-word-surface">
              {data?.portraits.has(node.id) && <CharacterPortrait person={data.portraits.get(node.id)!.person} scene={scenes[data.portraits.get(node.id)!.sceneIndex]} videoId={videoId} references={references} loading="lazy" />}
            </span>
            <small aria-hidden="true">{node.count}</small>
          </button>
        </div>)}
        {pending ? <p className="character-web-empty" role="status">Loading characters…</p> : !layout?.nodes.length && <p className="character-web-empty">No identified characters yet</p>}
      </div>
    </div>
  </div>
})
