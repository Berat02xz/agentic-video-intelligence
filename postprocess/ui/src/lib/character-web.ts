import { characterIds, scenePeople, type Scene } from "./video"

export interface WebCharacter { id: string; count: number; label: string }
export interface CharacterWebModel { characters: WebCharacter[]; unidentified: number; affinities: Map<string, number> }
export interface CharacterWord extends WebCharacter { x: number; y: number; width: number; height: number; size: number }
const pairKey = (a: string, b: string) => [a, b].sort().join("\0")
export const characterAffinity = (model: CharacterWebModel, a: string, b: string) => model.affinities.get(pairKey(a, b)) || 0

/** Frequency counts scenes once. Proximity combines shared and nearby saved scenes. */
export function characterWebModel(scenes: Scene[]): CharacterWebModel {
  const counts = new Map<string, number>(), affinities = new Map<string, number>()
  const ordered = [...scenes].sort((a, b) => a.source.scene_start_time - b.source.scene_start_time)
  const identities = ordered.map(characterIds)
  let unidentified = 0
  const add = (a: string, b: string, weight: number) => {
    if (a !== b) affinities.set(pairKey(a, b), (affinities.get(pairKey(a, b)) || 0) + weight)
  }
  ordered.forEach((scene, index) => {
    const ids = identities[index]
    ids.forEach(id => counts.set(id, (counts.get(id) || 0) + 1))
    unidentified += scenePeople(scene).filter(person => !person.characterId).length
    ids.forEach((a, i) => ids.slice(i + 1).forEach(b => add(a, b, 3)))
    for (let previous = index - 1; previous >= 0; previous--) {
      const gap = Math.max(0, scene.source.scene_start_time - ordered[previous].source.scene_end_time)
      if (gap >= 12) break
      ids.forEach(a => identities[previous].forEach(b => add(a, b, .65 * (1 - gap / 12))))
    }
  })
  return { characters: [...counts].map(([id, count]) => ({ id, count, label: id.replace(/^character_0*(\d+)$/, "Character $1").replace(/^character_/, "Character ") }))
    .sort((a, b) => b.count - a.count || a.id.localeCompare(b.id)), unidentified, affinities }
}

/** Pack portrait circles around a fixed leader, keeping related characters close. */
export function layoutCharacterWeb(model: CharacterWebModel, availableWidth: number) {
  const width = Math.max(220, availableWidth)
  const maximum = model.characters[0]?.count || 1
  const sizes = model.characters.map((character, index) => {
    const size = index === 0 ? 104 : Math.round(44 + 35 * Math.sqrt(character.count / maximum))
    return { ...character, size, width: size, height: size }
  })
  let height = Math.max(300, Math.ceil(sizes.reduce((area, item) => area + (item.width + 14) * (item.height + 14), 0) * 1.5 / width) + 36)
  const strongest = [...model.affinities.values()].reduce((maximum, value) => Math.max(maximum, value), 1)
  const distance = (dx: number, dy: number) => dx * dx + dy * dy
  // Extra height permits dense casts to scroll without hiding any characters.
  for (;;) {
    const nodes: CharacterWord[] = []
    let fits = true
    for (const [index, item] of sizes.entries()) {
      if (index === 0) { nodes.push({ ...item, x: width / 2, y: height / 2 }); continue }
      let best: { x: number; y: number; score: number } | undefined
      const angle = index * 2.399963
      const target = { x: width / 2 + Math.cos(angle) * 100, y: height / 2 + Math.sin(angle) * 100 }
      for (let y = item.height / 2 + 12; y <= height - item.height / 2 - 12; y += 12) {
        for (let x = item.width / 2 + 12; x <= width - item.width / 2 - 12; x += 12) {
          if (nodes.some(other => Math.hypot(x - other.x, y - other.y) < (item.size + other.size) / 2 + 12)) continue
          let score = distance(x - width / 2, y - height / 2) * (.08 + .2 * item.count / maximum)
          score += distance(x - target.x, y - target.y) * .04
          for (const other of nodes) score += characterAffinity(model, item.id, other.id) / strongest * distance(x - other.x, y - other.y)
          if (!best || score < best.score) best = { x, y, score }
        }
      }
      if (!best) { fits = false; break }
      nodes.push({ ...item, x: best.x, y: best.y })
    }
    if (fits) return { width, height, nodes }
    height = Math.ceil(height * 1.3)
  }
}
