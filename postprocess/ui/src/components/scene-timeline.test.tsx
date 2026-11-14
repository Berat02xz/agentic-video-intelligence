import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SceneTimeline } from "./scene-timeline"
import type { Scene } from "@/lib/video"

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0))
  vi.stubGlobal("cancelAnimationFrame", clearTimeout)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640)
  HTMLElement.prototype.scrollTo = vi.fn(function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options === "object") this.scrollLeft = options.left || 0
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it("windows a movie's timeline while preserving scrolling, selection, and seeking to distant scenes", async () => {
  const scenes: Scene[] = Array.from({ length: 2400 }, (_, index) => ({ status: "prepared", source: {
    scene_id: `scene_${String(index + 1).padStart(4, "0")}`, scene_start_time: index * 10, scene_end_time: (index + 1) * 10,
    frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`, faces: [], dialogue_context: [],
  } }))
  const onSelect = vi.fn()
  const props = { scenes, total: scenes.length, searchActive: false, scene: scenes[0], videoId: "test", time: 0,
    onLoop: vi.fn(), onSelect, onSeek: vi.fn(), onReset: vi.fn(), player: { current: null } }
  const view = render(<SceneTimeline {...props} />)
  expect(document.querySelectorAll("[data-timeline-scene]").length).toBeLessThan(25)
  const track = screen.getByLabelText("Scene thumbnails")
  track.scrollLeft = 1000 * 136
  fireEvent.scroll(track)
  const distant = await screen.findByRole("button", { name: "Jump to Scene 1001" })
  fireEvent.click(distant)
  expect(onSelect).toHaveBeenCalledWith(scenes[1000])
  expect(screen.queryByRole("button", { name: "Jump to Scene 01" })).toBeNull()
  view.rerender(<SceneTimeline {...props} scene={scenes[2200]} />)
  await waitFor(() => expect(screen.getByRole("button", { name: "Jump to Scene 2201" }).getAttribute("aria-pressed")).toBe("true"))
  expect(document.querySelectorAll("[data-timeline-scene]").length).toBeLessThan(25)
})
