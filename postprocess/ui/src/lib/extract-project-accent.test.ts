import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getPalette } from "colorthief"
import { extractProjectAccent } from "./extract-project-accent"
import type { Video } from "./video"

vi.mock("colorthief", () => ({ getPalette: vi.fn() }))
const video: Video = { video_id: "test", title: "Film", source_path: "source.mp4", has_characters: false }
beforeEach(() => {
  vi.mocked(getPalette).mockReset().mockResolvedValue([{ rgb: () => ({ r: 30, g: 140, b: 60 }), proportion: 1 }] as never)
  const pixels = new Uint8ClampedArray(192 * 108 * 4)
  for (let index = 0; index < pixels.length; index += 4) { pixels[index] = 30; pixels[index + 1] = 140; pixels[index + 2] = 60; pixels[index + 3] = 255 }
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: pixels }) } as never)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe("twenty-frame source sampling", () => {
  it("seeks a separate paused video twenty times without touching the visible player", async () => {
    const visible = document.createElement("video")
    visible.currentTime = 7
    const nodes: HTMLVideoElement[] = []
    const nativeCreate = document.createElement.bind(document)
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) => {
      const node = nativeCreate(tag)
      if (tag === "video") {
        const media = node as HTMLVideoElement
        let time = 0
        Object.defineProperties(media, { duration: { value: 40 }, videoWidth: { value: 192 }, videoHeight: { value: 108 },
          currentTime: { get: () => time, set: value => { time = value; queueMicrotask(() => media.dispatchEvent(new Event("seeked"))) } } })
        nodes.push(media)
      }
      return node
    }) as typeof document.createElement)
    const seeks: number[] = []
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (this: HTMLVideoElement) {
      if (this.hasAttribute("src")) queueMicrotask(() => this.dispatchEvent(new Event("loadeddata")))
    })
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {})
    vi.mocked(getPalette).mockImplementation(async () => {
      seeks.push(nodes[0].currentTime)
      return [{ rgb: () => ({ r: 30, g: 140, b: 60 }), proportion: 1 }] as never
    })
    const theme = await extractProjectAccent(video, { kind: "video", frames: [], sourceKey: "ct20-v1:video:test", expected: 20 }, new AbortController().signal)
    expect(theme?.sample_count).toBe(20)
    expect(seeks).toEqual(Array.from({ length: 20 }, (_, index) => 1 + index * 2))
    expect(play).not.toHaveBeenCalled()
    expect(visible.currentTime).toBe(7)
    expect(nodes[0].getAttribute("src")).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
  })
  it("aborts pending media decoding promptly and releases its source", async () => {
    let sampler: HTMLVideoElement | undefined
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(function (this: HTMLVideoElement) { if (this.hasAttribute("src")) sampler = this })
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {})
    const controller = new AbortController()
    const pending = extractProjectAccent(video, { kind: "video", frames: [], sourceKey: "ct20-v1:video:test", expected: 20 }, controller.signal)
    // Dynamic import completes before the detached decoder is created.
    await vi.waitFor(() => expect(sampler).toBeDefined())
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    expect(sampler!.getAttribute("src")).toBeNull()
    expect(getPalette).not.toHaveBeenCalled()
  })
})
