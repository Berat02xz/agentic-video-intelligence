import { afterEach, describe, expect, it, vi } from "vitest"
import { feedSearchIndex, SceneSearchIndex, type SearchRequest } from "./scene-search"
import { yieldToBrowser } from "./yield-to-browser"
import type { Scene } from "./video"

const searchScenes: Scene[] = [0, 1, 2].map(index => ({ status: "completed", source: {
  scene_id: `scene_${index + 1}`, scene_start_time: index * 10, scene_end_time: (index + 1) * 10,
  frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`,
  faces: index < 2 ? [{ face_id: `face_${index}`, character_id: index ? null : "character_1", bbox: [0, 0, 10, 10] }] : [],
  dialogue_context: index === 0 ? [{ segment_id: "speech", start_time: 0, end_time: 2, text: "Hello café [test]." }] : [],
}, analysis: { visual_summary: index === 1 ? "Copper bowl in a desert" : "An empty city", setting: null, characters: [], objects: [], visible_actions: [], visible_text: [], subjects: [], limitations: [], dialogue_summary: null } }))
const request = (overrides: Partial<SearchRequest> = {}): SearchRequest => ({ id: 1, key: "fixture", query: "", characters: [], scope: "all", ...overrides })
afterEach(() => vi.unstubAllGlobals())

describe("scene search index", () => {
  it("preserves literal, case-insensitive search across dialogue and analysis without matching field labels", async () => {
    const index = new SceneSearchIndex(); index.append(searchScenes, 0)
    expect((await index.search(request({ query: "CAFÉ" }), () => true))?.indices).toEqual([0])
    expect((await index.search(request({ query: "[test]" }), () => true))?.indices).toEqual([0])
    expect((await index.search(request({ query: " copper " }), () => true))?.indices).toEqual([1])
    expect((await index.search(request({ query: "objects" }), () => true))?.indices).toEqual([])
  })
  it("combines character filters with text and computes all scope counts in the same pass", async () => {
    const index = new SceneSearchIndex(); index.append(searchScenes, 0)
    expect(await index.search(request({ scope: "people" }), () => true)).toMatchObject({ indices: [0, 1], counts: [3, 1, 2, 1] })
    expect(await index.search(request({ characters: ["unknown"] }), () => true)).toMatchObject({ indices: [1], counts: [1, 0, 1, 1] })
    expect((await index.search(request({ query: "city", characters: ["character_1", "unknown"] }), () => true))?.indices).toEqual([0])
    expect((await index.search(request({ characters: ["character_1"], scope: "dialogue" }), () => true))?.indices).toEqual([0])
  })
  it("cancels an obsolete search at a task boundary instead of finishing stale work", async () => {
    const index = new SceneSearchIndex(); index.append(Array.from({ length: 3000 }, () => searchScenes[0]), 0)
    let clock = 0, current = true, resume!: () => void
    vi.spyOn(performance, "now").mockImplementation(() => clock += 10)
    vi.stubGlobal("scheduler", { yield: vi.fn(() => new Promise<void>(resolve => { resume = resolve })) })
    const result = index.search(request(), () => current)
    current = false; resume()
    expect(await result).toBeNull()
  })
  it("feeds small batches and stops serialization when the project is changed", async () => {
    const append = vi.fn()
    let current = true
    vi.stubGlobal("scheduler", { yield: vi.fn(async () => { if (append.mock.calls.length === 1) current = false }) })
    expect(await feedSearchIndex(Array.from({ length: 3000 }, () => searchScenes[0]), append, () => current)).toBe(false)
    expect(append).toHaveBeenCalledTimes(1)
    expect(append.mock.calls[0][0]).toHaveLength(32)
  })
  it("yields with the platform scheduler and has a timer fallback when it is unavailable", async () => {
    const schedule = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal("scheduler", { yield: schedule })
    await yieldToBrowser(); expect(schedule).toHaveBeenCalledTimes(1)
    vi.stubGlobal("scheduler", undefined)
    await expect(yieldToBrowser()).resolves.toBeUndefined()
  })
})
