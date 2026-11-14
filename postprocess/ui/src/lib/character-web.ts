import { characterIds, scenePeople, type Scene, type ScenePerson } from "./video"

export interface WebCharacter { id: string; count: number; label: string }
export interface CharacterWebModel { characters: WebCharacter[]; unidentified: number; affinities: Map<string, number> }
export interface CharacterWord extends WebCharacter { x: number; y: number; width: number; height: number; size: number }
export interface CharacterWebData { model: CharacterWebModel; portraits: Map<string, { person: ScenePerson; sceneIndex: number }> }
export interface CharacterWebLayout { width: number; height: number; nodes: CharacterWord[] }
export type CharacterWebRequest = { type: "append"; scenes: Scene[] } | { type: "ready" } | { type: "layout"; width: number }
export type CharacterWebReply = { type: "data"; data: CharacterWebData } | { type: "layout"; layout: CharacterWebLayout }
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
export function* packCharacterWeb(model: CharacterWebModel, availableWidth: number): Generator<void, CharacterWebLayout> {
  const width = Math.max(220, availableWidth)
  const maximum = model.characters[0]?.count || 1
  const largest = Math.min(width * .52, 184, 104 + 12 * Math.log2(maximum))
  const cellSize = Math.ceil(largest + 12)
  const sizes = model.characters.map(character => {
    // Circle area reflects frequency, with a small minimum for rare-character hit targets.
    const size = Math.round(Math.sqrt(34 ** 2 + (largest ** 2 - 34 ** 2) * character.count / maximum))
    return { ...character, size, width: size, height: size }
  })
  let height = Math.max(300, Math.ceil(sizes.reduce((area, item) => area + (item.width + 14) * (item.height + 14), 0) * 1.5 / width) + 36)
  const distance = (dx: number, dy: number) => dx * dx + dy * dy
  // Extra height permits dense casts to scroll without hiding any characters.
  for (;;) {
    const nodes: CharacterWord[] = []
    const cells = new Map<string, CharacterWord[]>()
    const insert = (node: CharacterWord) => {
      nodes.push(node)
      const key = `${Math.floor(node.x / cellSize)},${Math.floor(node.y / cellSize)}`
      const cell = cells.get(key) || []
      cell.push(node); cells.set(key, cell)
    }
    const collides = (x: number, y: number, size: number) => {
      const cx = Math.floor(x / cellSize), cy = Math.floor(y / cellSize)
      for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) {
        for (const other of cells.get(`${a},${b}`) || []) {
          if (distance(x - other.x, y - other.y) < ((size + other.size) / 2 + 12) ** 2) return true
        }
      }
      return false
    }
    let fits = true
    for (const [index, item] of sizes.entries()) {
      if (index === 0) { insert({ ...item, x: width / 2, y: height / 2 }); continue }
      let best: { x: number; y: number; score: number } | undefined
      const angle = index * 2.399963
      const target = { x: width / 2 + Math.cos(angle) * 100, y: height / 2 + Math.sin(angle) * 100 }
      const related = nodes.map(node => ({ node, affinity: characterAffinity(model, item.id, node.id) }))
        .filter(entry => entry.affinity > 0).sort((a, b) => b.affinity - a.affinity).slice(0, 6)
      const strongest = related[0]?.affinity || 1
      // Evaluate the packing frontier, rather than every pixel-grid cell in the surface.
      for (const anchor of nodes) {
        const radius = (item.size + anchor.size) / 2 + 13
        for (let step = 0; step < 16; step++) {
          const direction = step * Math.PI / 8 + angle
          const x = anchor.x + Math.cos(direction) * radius, y = anchor.y + Math.sin(direction) * radius
          if (x < item.width / 2 + 12 || x > width - item.width / 2 - 12 || y < item.height / 2 + 12 || y > height - item.height / 2 - 12 || collides(x, y, item.size)) continue
          let score = distance(x - width / 2, y - height / 2) * (.08 + .2 * item.count / maximum)
          score += distance(x - target.x, y - target.y) * .04
          for (const { node, affinity } of related) score += affinity / strongest * distance(x - node.x, y - node.y)
          if (!best || score < best.score) best = { x, y, score }
        }
      }
      if (!best) { fits = false; break }
      insert({ ...item, x: best.x, y: best.y })
      yield
    }
    if (fits) return { width, height, nodes }
    height = Math.ceil(height * 1.3)
  }
}

export function layoutCharacterWeb(model: CharacterWebModel, width: number): CharacterWebLayout {
  const packing = packCharacterWeb(model, width)
  let next = packing.next()
  while (!next.done) next = packing.next()
  return next.value
}

export function characterWebData(scenes: Scene[]): CharacterWebData {
  const portraits: CharacterWebData["portraits"] = new Map()
  scenes.forEach((scene, sceneIndex) => {
    for (const person of scenePeople(scene)) {
      if (person.characterId && (!portraits.has(person.characterId) || (!portraits.get(person.characterId)?.person.face && person.face))) portraits.set(person.characterId, { person, sceneIndex })
    }
  })
  return { model: characterWebModel(scenes), portraits }
}
