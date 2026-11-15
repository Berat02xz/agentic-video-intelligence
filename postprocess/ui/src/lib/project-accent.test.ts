import { describe, expect, it } from "vitest"
import { accentForeground, applyProjectAccent, chooseProjectAccent, contrastRatio, hslHex, projectAccentPlan, validAccentTheme, type PaletteColor } from "./project-accent"
import type { Scene, Video } from "./video"

const video: Video = { video_id: "fixture", title: "Film", source_path: "source.mp4", has_characters: false }
function scenes(count: number): Scene[] {
  return Array.from({ length: count }, (_, index) => ({ status: "completed", source: {
    scene_id: `scene_${index}`, scene_start_time: index * 10, scene_end_time: index * 10 + 10,
    frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`, faces: [], dialogue_context: [],
  } }))
}
const color = (r: number, g: number, b: number, proportion: number): PaletteColor => ({ r, g, b, proportion })

describe("automatic project accents", () => {
  it("samples exactly twenty distinct frames spread over the entire video", () => {
    const plan = projectAccentPlan(video, scenes(100))
    expect(plan.kind).toBe("frames")
    expect(plan.frames.map(scene => scene.source.frame_timestamp)).toEqual(Array.from({ length: 20 }, (_, i) => 25 + i * 50))
    expect(new Set(plan.frames.map(scene => scene.source.frame_path)).size).toBe(20)
    expect(plan.sourceKey).toBe(projectAccentPlan(video, [...scenes(100)].reverse()).sourceKey)
    const changed = scenes(100); changed[2].source.frame_path = "frames/replaced.jpg"
    expect(projectAccentPlan(video, changed).sourceKey).not.toBe(plan.sourceKey)
  })
  it("requests twenty source frames when saved scenes are sparse, and uses available images if no source exists", () => {
    expect(projectAccentPlan(video, scenes(3))).toMatchObject({ kind: "video", expected: 20 })
    expect(projectAccentPlan({ ...video, source_path: null }, scenes(3))).toMatchObject({ kind: "frames", expected: 3 })
    expect(projectAccentPlan({ ...video, source_path: null }, [])).toMatchObject({ expected: 0 })
    expect(validAccentTheme({ color: "#abcdef", sample_count: 20, source_key: projectAccentPlan(video, scenes(100)).sourceKey })).toBe(true)
    expect(validAccentTheme({ color: "red; background:url(x)", sample_count: 20, source_key: "ct20-v1:frames:abc" })).toBe(false)
  })
  it("chooses recurring green over black borders, white highlights, and an isolated saturated red shot", () => {
    const palettes = Array.from({ length: 20 }, (_, index) => [color(0, 0, 0, .6), color(255, 255, 255, .15),
      index === 19 ? color(255, 0, 0, .25) : color(30, 125, 55, .25)])
    const result = chooseProjectAccent(palettes)
    const [r, g, b] = [1, 3, 5].map(offset => parseInt(result.slice(offset, offset + 2), 16))
    expect(g).toBeGreaterThan(r * 1.3); expect(g).toBeGreaterThan(b * 1.15)
  })
  it("finds amber in warm footage and gives monochrome material a neutral accent", () => {
    const amber = chooseProjectAccent(Array.from({ length: 20 }, () => [color(160, 100, 35, .8), color(25, 25, 25, .2)]))
    const [r, g, b] = [1, 3, 5].map(offset => parseInt(amber.slice(offset, offset + 2), 16))
    expect(r).toBeGreaterThan(g); expect(g).toBeGreaterThan(b)
    expect(chooseProjectAccent([[color(15, 15, 15, .8), color(230, 230, 230, .2)]])).toBe("#d2d5cb")
  })
  it("retains dark color grading instead of selecting small warm highlights in every frame", () => {
    const palettes = Array.from({ length: 20 }, () => [color(12, 22, 13, .7), color(45, 72, 49, .15), color(130, 88, 65, .05), color(4, 4, 7, .1)])
    const result = chooseProjectAccent(palettes)
    const [r, g, b] = [1, 3, 5].map(offset => parseInt(result.slice(offset, offset + 2), 16))
    expect(g).toBeGreaterThan(r * 1.2); expect(g).toBeGreaterThan(b * 1.2)
  })
  it("keeps every generated hue readable on the canvas and its button labels readable", () => {
    for (let hue = 0; hue < 360; hue += 5) {
      const accent = hslHex(hue, .78, .70)
      expect(contrastRatio(accent, "#26271f")).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(accent, accentForeground(accent))).toBeGreaterThanOrEqual(4.5)
    }
  })
  it("keeps project accent text readable on white without changing filled highlights", () => {
    for (const color of ["#ffffff", "#000000", "#eef080", "#ffaaaa", "#aaffaa", "#aaaaff"]) {
      applyProjectAccent(color, true)
      const style = document.documentElement.style
      expect(style.getPropertyValue("--primary")).toBe(color)
      expect(contrastRatio(style.getPropertyValue("--accent-ink"), "#f2f2ef")).toBeGreaterThanOrEqual(4.5)
      applyProjectAccent(color)
      expect(style.getPropertyValue("--accent-ink")).toBe(color)
    }
  })
})
