import { describe, expect, it } from "vitest"
import { characterAffinity, characterWebModel, layoutCharacterWeb } from "./character-web"
import type { Scene } from "./video"

function scene(index: number, ids: (string | null)[]): Scene {
  return { status: "completed", source: { scene_id: `scene_${index}`, scene_start_time: index * 10, scene_end_time: index * 10 + 5,
    frame_timestamp: index * 10, frame_path: "frame.jpg", dialogue_context: [],
    faces: ids.map((id, face) => ({ face_id: `face_${face}`, character_id: id, bbox: [0, 0, 10, 10] })) } }
}

describe("character frequency and proximity", () => {
  it("counts identities once per scene and merges unidentified descriptions with matching face detections", () => {
    const first = scene(0, ["character_001", "character_001", null])
    first.analysis = { visual_summary: "", setting: null, characters: [{ face_id: "face_2", character_id: null,
      appearance: "Person", facial_expression: null, apparent_emotion: null, actions: [] }], subjects: [], objects: [], visible_actions: [], visible_text: [], dialogue_summary: null, limitations: [] }
    const model = characterWebModel([first, scene(1, ["character_001", "character_002", null])])
    expect(model.characters.map(({ id, count }) => [id, count])).toEqual([["character_001", 2], ["character_002", 1]])
    expect(model.unidentified).toBe(2)
  })
  it("prioritizes shared scenes, retains nearby appearances, and gives distant characters no invented connection", () => {
    const model = characterWebModel([scene(0, ["a", "b"]), scene(1, ["c"]), scene(9, ["d"])])
    expect(characterAffinity(model, "a", "b")).toBeGreaterThan(characterAffinity(model, "a", "c"))
    expect(characterAffinity(model, "a", "c")).toBeGreaterThan(0)
    expect(characterAffinity(model, "a", "d")).toBe(0)
    expect(characterAffinity(model, "b", "a")).toBe(characterAffinity(model, "a", "b"))
  })
  it.each([260, 462])("keeps the leader central and every portrait separated and reachable at %ipx", width => {
    const model = characterWebModel(Array.from({ length: 24 }, (_, i) => scene(i, ["character_001", `character_${String(i + 2).padStart(3, "0")}`])))
    const layout = layoutCharacterWeb(model, width)
    expect(layout.nodes).toHaveLength(25)
    expect(layout.nodes[0].id).toBe("character_001")
    expect(layout.nodes[0].x).toBe(width / 2)
    expect(layout.nodes[0].y).toBe(layout.height / 2)
    expect(layout.nodes.slice(1).every(node => node.size < layout.nodes[0].size)).toBe(true)
    for (const [index, node] of layout.nodes.entries()) {
      expect(node.x - node.width / 2).toBeGreaterThanOrEqual(0)
      expect(node.x + node.width / 2).toBeLessThanOrEqual(width)
      expect(node.y - node.height / 2).toBeGreaterThanOrEqual(0)
      expect(node.y + node.height / 2).toBeLessThanOrEqual(layout.height)
      for (const other of layout.nodes.slice(index + 1)) expect(
        Math.hypot(node.x - other.x, node.y - other.y) >= (node.size + other.size) / 2 + 11
      ).toBe(true)
    }
    expect(layoutCharacterWeb(model, width)).toEqual(layout)
  })
  it("handles a single character and an entirely unidentified cast", () => {
    expect(layoutCharacterWeb(characterWebModel([scene(0, [null])]), 462).nodes).toEqual([])
    const layout = layoutCharacterWeb(characterWebModel([scene(0, ["a"])]), 462)
    expect(layout.nodes).toHaveLength(1)
    expect(layout.nodes[0].x).toBe(231)
    expect(layout.nodes[0].y).toBe(layout.height / 2)
  })
  it("gives frequent characters visibly different sizes across the full count range", () => {
    const counts = [474, 204, 193, 106, 84, 32, 8, 2, 1]
    const layout = layoutCharacterWeb({ characters: counts.map((count, index) => ({ id: `c${index}`, label: `Character ${index}`, count })), unidentified: 0, affinities: new Map() }, 1200)
    expect(layout.nodes[0].size).toBeGreaterThan(170)
    expect(layout.nodes[1].size).toBeGreaterThan(110)
    expect(layout.nodes.at(-1)!.size).toBeLessThan(40)
    expect(new Set(layout.nodes.map(node => node.size)).size).toBe(counts.length)
    expect(layout.nodes.every((node, index) => !index || node.size < layout.nodes[index - 1].size)).toBe(true)
  })
})
