import { ACCENT_SAMPLES, chooseProjectAccent, type AccentPlan, type PaletteColor } from "./project-accent"
import { mediaUrl, type AccentTheme, type Video } from "./video"

const cancelled = () => new DOMException("Accent extraction cancelled", "AbortError")

function loadImage(src: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return }
    const image = new Image()
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener("abort", abort); image.onload = null; image.onerror = null }
    const abort = () => { cleanup(); image.src = ""; reject(cancelled()) }
    const timer = setTimeout(() => { cleanup(); image.src = ""; reject(new Error("Frame unavailable")) }, 8000)
    signal.addEventListener("abort", abort, { once: true })
    image.onload = () => { cleanup(); resolve(image) }
    image.onerror = () => { cleanup(); reject(new Error("Frame unavailable")) }
    image.src = src
  })
}

/** Small canvases keep quantization cheap; crop straight black borders before voting. */
function frameCanvas(source: CanvasImageSource, width: number, height: number) {
  if (!(width > 0 && height > 0)) throw new Error("Frame has no image data")
  const canvas = document.createElement("canvas")
  const scale = Math.min(1, 192 / Math.max(width, height))
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (!context) throw new Error("Image sampling unavailable")
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height)
  const visible = (x: number, y: number) => {
    const offset = (y * canvas.width + x) * 4
    return Math.max(pixels.data[offset], pixels.data[offset + 1], pixels.data[offset + 2]) > 22
  }
  const row = (y: number) => { let lit = 0; for (let x = 0; x < canvas.width; x++) if (visible(x, y)) lit++; return lit > canvas.width * .25 }
  const column = (x: number) => { let lit = 0; for (let y = 0; y < canvas.height; y++) if (visible(x, y)) lit++; return lit > canvas.height * .25 }
  let top = 0, bottom = canvas.height - 1, left = 0, right = canvas.width - 1
  while (top < canvas.height * .24 && !row(top)) top++
  while (bottom > canvas.height * .76 && !row(bottom)) bottom--
  while (left < canvas.width * .24 && !column(left)) left++
  while (right > canvas.width * .76 && !column(right)) right--
  const cropped = document.createElement("canvas")
  cropped.width = right - left + 1; cropped.height = bottom - top + 1
  const target = cropped.getContext("2d", { willReadFrequently: true })!
  target.drawImage(canvas, left, top, cropped.width, cropped.height, 0, 0, cropped.width, cropped.height)
  return cropped
}

function mediaEvent(node: HTMLVideoElement, event: string, signal: AbortSignal, start: () => void) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return }
    const cleanup = () => { clearTimeout(timer); node.removeEventListener(event, done); node.removeEventListener("error", fail); signal.removeEventListener("abort", abort) }
    const done = () => { cleanup(); resolve() }
    const fail = () => { cleanup(); reject(new Error("Video sampling unavailable")) }
    const abort = () => { cleanup(); reject(cancelled()) }
    const timer = setTimeout(fail, 8000)
    node.addEventListener(event, done, { once: true }); node.addEventListener("error", fail, { once: true }); signal.addEventListener("abort", abort, { once: true })
    try { start() } catch { fail() }
  })
}

/** Never seek, play, or attach listeners to the workspace's visible media element. */
export async function extractProjectAccent(video: Video, plan: AccentPlan, signal: AbortSignal): Promise<AccentTheme | null> {
  if (!plan.expected) return null
  const { getPalette } = await import("colorthief")
  const palettes: PaletteColor[][] = []
  const sample = async (canvas: HTMLCanvasElement) => {
    if (signal.aborted) throw cancelled()
    const palette = await getPalette(canvas, { colorCount: 8, quality: 3, colorSpace: "oklch", minSaturation: .08, signal })
    palettes.push((palette || []).map(color => ({ ...color.rgb(), proportion: color.proportion })))
  }
  if (plan.kind === "video") {
    const source = document.createElement("video")
    source.muted = true; source.playsInline = true; source.preload = "auto"
    try {
      await mediaEvent(source, "loadeddata", signal, () => { source.src = mediaUrl(video.video_id, video.source_path)!; source.load() })
      if (!Number.isFinite(source.duration) || source.duration <= 0) return null
      for (let index = 0; index < ACCENT_SAMPLES; index++) {
        await mediaEvent(source, "seeked", signal, () => { source.currentTime = source.duration * (index + .5) / ACCENT_SAMPLES })
        await sample(frameCanvas(source, source.videoWidth, source.videoHeight))
      }
    } catch (error) {
      if (signal.aborted) throw error
      palettes.length = 0
      // An unsupported source codec can still have usable saved scene frames.
      for (const scene of plan.frames) {
        try {
          const image = await loadImage(mediaUrl(video.video_id, scene.source.frame_path)!, signal)
          await sample(frameCanvas(image, image.naturalWidth, image.naturalHeight))
        } catch (reason) { if (signal.aborted) throw reason }
      }
    } finally { source.pause(); source.removeAttribute("src"); source.load() }
  } else {
    for (const scene of plan.frames) {
      try {
        const image = await loadImage(mediaUrl(video.video_id, scene.source.frame_path)!, signal)
        await sample(frameCanvas(image, image.naturalWidth, image.naturalHeight))
      } catch (reason) { if (signal.aborted) throw reason }
    }
  }
  if (signal.aborted) throw cancelled()
  return palettes.length ? { color: chooseProjectAccent(palettes), sample_count: palettes.length, source_key: plan.sourceKey } : null
}
