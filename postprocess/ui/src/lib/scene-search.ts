import { characterIds, hasUnknown, sceneFields, type Scene } from "./video"
import { yieldToBrowser } from "./yield-to-browser"

export interface SearchCriteria { query: string; characters: string[]; scope: string }
export interface SearchRequest extends SearchCriteria { id: number; key: string }
export interface SearchResult { id: number; key: string; query: string; filtered: boolean; indices: number[]; counts: [number, number, number, number] }
export type SearchMessage = { type: "append"; offset: number; scenes: Scene[] } | { type: "ready" } | { type: "search"; request: SearchRequest }
interface Record { text: string; characters: string[]; dialogue: boolean; people: boolean; unknown: boolean }

/** Text and scene metadata are indexed once, never reconstructed on each keystroke. */
export class SceneSearchIndex {
  private records: Record[] = []
  append(scenes: Scene[], offset: number) {
    scenes.forEach((scene, index) => {
      this.records[offset + index] = { text: sceneFields(scene).map(field => field.text).join(" ").toLowerCase(),
        characters: characterIds(scene), dialogue: scene.source.dialogue_context.length > 0,
        people: scene.source.faces.length > 0 || Boolean(scene.analysis?.characters?.length), unknown: hasUnknown(scene) }
    })
  }
  async search(request: SearchRequest, current: () => boolean): Promise<SearchResult | null> {
    const needle = request.query.trim().toLowerCase()
    const indices: number[] = [], counts: SearchResult["counts"] = [0, 0, 0, 0]
    let deadline = performance.now() + 8
    for (let index = 0; index < this.records.length; index++) {
      const record = this.records[index]
      if ((!needle || record.text.includes(needle)) && (!request.characters.length || request.characters.some(id => id === "unknown" ? record.unknown : record.characters.includes(id)))) {
        counts[0]++; if (record.dialogue) counts[1]++; if (record.people) counts[2]++; if (record.unknown) counts[3]++
        if (request.scope === "all" || (request.scope === "dialogue" && record.dialogue) || (request.scope === "people" && record.people) || (request.scope === "unknown" && record.unknown)) indices.push(index)
      }
      if (index % 32 === 31 && performance.now() >= deadline) {
        await yieldToBrowser()
        if (!current()) return null
        deadline = performance.now() + 8
      }
    }
    return current() ? { id: request.id, key: request.key, query: request.query,
      filtered: Boolean(needle || request.characters.length || request.scope !== "all"), indices, counts } : null
  }
}

/** Bound serialization/indexing work too, so loading a rich snapshot stays interactive. */
export async function feedSearchIndex(scenes: Scene[], append: (batch: Scene[], offset: number) => void, current: () => boolean) {
  for (let offset = 0; offset < scenes.length; offset += 32) {
    await yieldToBrowser()
    if (!current()) return false
    append(scenes.slice(offset, offset + 32), offset)
  }
  return current()
}
