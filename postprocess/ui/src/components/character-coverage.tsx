import { useMemo } from "react"
import { Users } from "lucide-react"
import { PreviewImage } from "@/components/preview-image"
import { characterIds, hasUnknown, type Scene } from "@/lib/video"

export function CharacterCoverage({ scenes, videoId, references, onCharacter }: {
  scenes: Scene[]; videoId: string; references: Map<string, string>; onCharacter: (id: string) => void
}) {
  const rows = useMemo(() => {
    const counts = new Map<string, number>()
    for (const scene of scenes) {
      const ids = characterIds(scene)
      if (hasUnknown(scene)) ids.push("unknown")
      for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1)
    }
    return [...counts].map(([id, count]) => ({ id, count, coverage: Math.round(count / Math.max(1, scenes.length) * 100) }))
      .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
  }, [scenes])
  return <section className="character-coverage" aria-label="Character coverage">
    <header><h2>Character coverage</h2><span>{rows.filter(row => row.id !== "unknown").length} characters</span></header>
    {rows.length ? <ol className="coverage-list" role="list">
      {rows.map(row => <li key={row.id}><button className="coverage-row" aria-label={`Explore ${row.id}`}
        aria-description={`${row.count} of ${scenes.length} scenes, ${row.coverage}% coverage`} onClick={() => onCharacter(row.id)}>
        <span className="coverage-portrait"><span aria-hidden="true">{row.id === "unknown" ? <Users size={14} /> : row.id.split("_").at(-1)}</span>{references.has(row.id) && <PreviewImage videoId={videoId} path={references.get(row.id)} alt="" width={32} height={32} loading="lazy" onError={event => { event.currentTarget.hidden = true }} />}</span>
        <span className="coverage-body"><span className="coverage-label"><span>{row.id === "unknown" ? "Unidentified" : row.id.replace("character_", "Character ")}</span><span>{row.count} scenes</span></span>
          <span className="coverage-track" aria-hidden="true"><span style={{ width: `${row.coverage}%` }} /></span>
        </span><span className="coverage-value">{row.coverage}%</span>
      </button></li>)}
    </ol> : <p className="analytics-empty">No characters yet.</p>}
  </section>
}
