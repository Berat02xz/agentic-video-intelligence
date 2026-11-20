import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { WorkspaceSearch, type WorkspaceActivity } from "./workspace-search"

vi.mock("thinking-orbs", () => ({ ThinkingOrb: () => <canvas /> }))
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

function activity(phase: string, preview = false): WorkspaceActivity {
  return { phase, label: phase, count: "3 scenes", sceneCount: 3, done: 42, detail: "42%", progress: .42,
    videoId: "test", running: true, complete: false, preview, onDismiss: vi.fn() }
}
function bar(value: WorkspaceActivity) {
  return <WorkspaceSearch activity={value} query="" onQuery={vi.fn()} searchRef={{ current: null }} resultCount={0} totalCount={0} filtered={false}
    onReset={vi.fn()} onPlayHost={vi.fn()} onActionsHost={vi.fn()} projectPicker={null} />
}

it("cuts the straight line only for a new scene count and stops on pause", () => {
  const initial = activity("scenes")
  const view = render(bar(initial))
  expect(document.querySelector(".scene-cut-mark")).toBeNull()
  view.rerender(bar({ ...initial, sceneCount: 4 }))
  const hit = document.querySelector(".scene-cut-mark")
  expect(hit).toBeTruthy()
  view.rerender(bar({ ...initial, sceneCount: 4 }))
  expect(document.querySelector(".scene-cut-mark")).toBe(hit)
  fireEvent.click(screen.getByRole("button", { name: "Pause status animation" }))
  view.rerender(bar({ ...initial, sceneCount: 5 }))
  expect(document.querySelector(".scene-cut-line")!.getAttribute("data-paused")).toBe("true")
  expect(document.querySelector(".scene-cut-mark")).toBe(hit)
})

it("animates accent placeholders in frame previews without image requests and bounds the queue", () => {
  render(bar(activity("frames", true)))
  expect(screen.getAllByRole("listitem")).toHaveLength(8)
  expect(document.querySelector("img")).toBeNull()
  expect(screen.getByLabelText("Frame 42 preview")).toBeTruthy()
  act(() => vi.advanceTimersByTime(1100))
  expect(screen.getByLabelText("Frame 43 preview")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Pause status animation" }))
  act(() => vi.advanceTimersByTime(5000))
  expect(screen.queryByLabelText("Frame 44 preview")).toBeNull()
})

it("previews solid face bubbles and byte particles, with cleanup on a stage change", () => {
  const view = render(bar(activity("faces", true)))
  expect(screen.getAllByRole("img").length).toBeGreaterThan(0)
  expect(document.querySelector("img")).toBeNull()
  expect(screen.getByRole("list", { name: "Live face bank, newest first" })).toBeTruthy()
  view.rerender(bar(activity("upload", true)))
  expect(screen.queryByRole("list")).toBeNull()
  expect(document.querySelectorAll(".upload-bytes > span")).toHaveLength(6)
  fireEvent.click(screen.getByRole("button", { name: "Pause status animation" }))
  expect(document.querySelector(".upload-bytes")!.getAttribute("data-paused")).toBe("true")
})

it("shows saved-frame thumbnail paths only in live extraction", () => {
  render(bar(activity("frames")))
  expect(screen.getByAltText("Extracted frame 42").getAttribute("src")).toContain("scene_0042.jpg")
  expect(document.querySelector(".processing-placeholder")).toBeNull()
})
