import type { AccentTheme, Scene, Video } from "./video"

export const DEFAULT_ACCENT = "#eef080"
export const ACCENT_SAMPLES = 20
// Include the palette-voting revision so previously cached results are resampled.
const VERSION = "ct20-v1:palette2"
export interface PaletteColor { r: number; g: number; b: number; proportion: number }
export interface AccentPlan { kind: "frames" | "video"; frames: Scene[]; sourceKey: string; expected: number }

function fingerprint(value: string) {
  let hash = 2166136261
  for (const character of value) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619)
  return (hash >>> 0).toString(16)
}

/** Choose distinct saved frames nearest twenty evenly spaced points in source time. */
export function projectAccentPlan(video: Video, scenes: Scene[]): AccentPlan {
  const unique = [...new Map(scenes.filter(scene => scene.source.frame_path).map(scene => [scene.source.frame_path, scene])).values()]
    .sort((a, b) => a.source.frame_timestamp - b.source.frame_timestamp)
  if (unique.length < ACCENT_SAMPLES && video.source_path) return {
    kind: "video", frames: unique, sourceKey: `${VERSION}:video:${fingerprint(video.source_path)}`, expected: ACCENT_SAMPLES,
  }
  let frames = unique
  if (unique.length > ACCENT_SAMPLES) {
    frames = []
    let previous = -1
    const start = unique[0].source.scene_start_time, end = unique.at(-1)!.source.scene_end_time
    for (let index = 0; index < ACCENT_SAMPLES; index++) {
      const target = start + (index + .5) / ACCENT_SAMPLES * (end - start)
      let best = previous + 1
      for (let candidate = best + 1; candidate <= unique.length - (ACCENT_SAMPLES - index); candidate++) {
        if (Math.abs(unique[candidate].source.frame_timestamp - target) < Math.abs(unique[best].source.frame_timestamp - target)) best = candidate
      }
      frames.push(unique[best]); previous = best
    }
  }
  return { kind: "frames", frames, expected: frames.length,
    sourceKey: `${VERSION}:frames:${fingerprint(frames.map(frame => `${frame.source.frame_path}:${frame.source.frame_timestamp}`).join("|"))}` }
}

export function validAccentTheme(value: unknown, sourceKey?: string): value is AccentTheme {
  if (!value || typeof value !== "object") return false
  const theme = value as AccentTheme
  return typeof theme.color === "string" && /^#[\da-f]{6}$/i.test(theme.color) && Number.isInteger(theme.sample_count) && theme.sample_count >= 1 && theme.sample_count <= ACCENT_SAMPLES
    && typeof theme.source_key === "string" && /^ct20-v1:[a-z0-9:_-]{1,100}$/.test(theme.source_key) && (!sourceKey || sourceKey === theme.source_key)
}

function hsl({ r, g, b }: PaletteColor) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min, lightness = (max + min) / 2
  let hue = 0
  if (delta) hue = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return { hue: (hue * 60 + 360) % 360, saturation: delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0, lightness }
}

export function hslHex(hue: number, saturation: number, lightness: number) {
  const a = saturation * Math.min(lightness, 1 - lightness)
  const component = (n: number) => {
    const k = (n + hue / 30) % 12
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, "0")
  }
  return `#${component(0)}${component(8)}${component(4)}`
}

/** Repeated hue families outweigh a vivid object in one frame; neutral pixels have no vote. */
export function chooseProjectAccent(palettes: PaletteColor[][]): string {
  const points = palettes.flatMap((palette, frame) => palette.flatMap(color => {
    const value = hsl(color)
    const chroma = Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b)
    // Dark color grading is still color. Removing it favors tiny warm highlights
    // over a film's dominant green/blue shadows. Reject near-black noise instead.
    if (value.saturation < .13 || value.lightness < .035 || value.lightness > .88 || chroma < 8 || color.proportion <= 0) return []
    return [{ ...value, frame, weight: color.proportion ** .75 * value.saturation ** .75 }]
  }))
  if (!points.length) return "#d2d5cb"
  const distance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b))
  let winner = points[0], best = -1
  for (const point of points) {
    const frames = new Map<number, number>()
    for (const other of points) if (distance(point.hue, other.hue) <= 24) frames.set(other.frame, Math.min(1, (frames.get(other.frame) || 0) + other.weight))
    const coverage = [...frames.values()].filter(weight => weight >= .05).length / Math.max(1, palettes.length)
    const score = [...frames.values()].reduce((sum, weight) => sum + weight, 0) * (.25 + .75 * coverage ** 1.3)
    if (score > best) { best = score; winner = point }
  }
  const family = points.filter(point => distance(point.hue, winner.hue) <= 24)
  const weight = family.reduce((sum, point) => sum + point.weight, 0)
  const x = family.reduce((sum, point) => sum + Math.cos(point.hue * Math.PI / 180) * point.weight, 0)
  const y = family.reduce((sum, point) => sum + Math.sin(point.hue * Math.PI / 180) * point.weight, 0)
  const hue = (Math.atan2(y, x) * 180 / Math.PI + 360) % 360
  const saturation = Math.max(.52, Math.min(.78, family.reduce((sum, point) => sum + point.saturation * point.weight, 0) / weight * 1.2))
  return hslHex(hue, saturation, .70)
}

export function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
  }
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + .05) / (dark + .05)
}

export function accentForeground(color: string) {
  if (contrastRatio(color, "#15170f") >= 4.5) return "#15170f"
  return contrastRatio(color, "#000000") >= contrastRatio(color, "#ffffff") ? "#000000" : "#ffffff"
}

export function applyProjectAccent(color: string, whiteMode = false) {
  const style = document.documentElement.style
  // Keep the sampled color for filled highlights, but darken accent text on white.
  let ink = color
  if (whiteMode) {
    const channels = [1, 3, 5].map(offset => Number.parseInt(color.slice(offset, offset + 2), 16))
    for (let mix = .05; contrastRatio(ink, "#f2f2ef") < 4.5 && mix <= 1; mix += .05) {
      ink = `#${channels.map(channel => Math.round(channel * (1 - mix)).toString(16).padStart(2, "0")).join("")}`
    }
  }
  style.setProperty("--primary", color)
  style.setProperty("--accent-ink", ink)
  style.setProperty("--primary-foreground", accentForeground(color))
  style.setProperty("--ring", ink)
  style.setProperty("--chart-1", ink)
  style.setProperty("--active-border", "color-mix(in srgb, var(--primary) 55%, transparent)")
  style.setProperty("--active-surface", "color-mix(in srgb, var(--primary) 8%, transparent)")
  style.setProperty("--status", color)
}
