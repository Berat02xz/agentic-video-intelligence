import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { SceneBrowser } from "./scene-browser"
import type { Scene } from "@/lib/video"

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(callback, 0))
  vi.stubGlobal("cancelAnimationFrame", clearTimeout)
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(370)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(500)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it("renders only visible rows for 3,000 scenes, scrolls without seeking, and resets safely after filtering", async () => {
  const scenes: Scene[] = Array.from({ length: 3000 }, (_, index) => ({ status: "prepared", source: {
    scene_id: `scene_${String(index + 1).padStart(4, "0")}`, scene_start_time: index * 10, scene_end_time: (index + 1) * 10,
    frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`, faces: [], dialogue_context: [],
  } }))
  const onSelect = vi.fn(), counts: [string, string, number][] = [["all", "All", 3000]]
  const props = { scenes, total: scenes.length, videoId: "test", activeId: scenes[0].source.scene_id, loading: false,
    searchActive: false, characters: [], scope: "all", counts, onScope: vi.fn(), onCharacter: vi.fn(), onSelect, onReset: vi.fn() }
  const view = render(<SceneBrowser {...props} />)
  expect(document.querySelectorAll("[data-scene-id]").length).toBeLessThan(60)
  const scroll = screen.getByRole("region", { name: "Scrollable scenes" })
  scroll.scrollTop = 30000; fireEvent.scroll(scroll)
  await waitFor(() => expect(screen.queryByRole("button", { name: "Select Scene 01 at 00:00" })).toBeNull())
  expect(onSelect).not.toHaveBeenCalled()
  const frame = screen.getAllByRole("button", { name: /^Select Scene/ })[3]
  const id = frame.getAttribute("data-scene-id")
  fireEvent.click(frame)
  expect(onSelect).toHaveBeenCalledWith(scenes.find(scene => scene.source.scene_id === id))
  view.rerender(<SceneBrowser {...props} scenes={scenes.slice(-6)} searchActive />)
  expect(scroll.scrollTop).toBe(0)
  expect(screen.getAllByRole("button", { name: /^Select Scene/ })).toHaveLength(6)
  view.rerender(<SceneBrowser {...props} scenes={[]} />)
  expect(screen.getByText("No matching scenes")).toBeTruthy()
})
