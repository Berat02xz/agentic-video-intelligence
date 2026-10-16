/** Regression checks for seeking, scrolling, filtering, and original-frame face geometry. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import App from "./App"
import { FaceFrame } from "./components/face-frame"
import { VideoPlayer } from "./components/video-player"
import { SectionCards } from "./components/section-cards"
import { faceRectangle, mediaUrl, nearestVisibleScene, prepareScenes, sceneAtTime, type Scene } from "./lib/video"

const scenes: Scene[] = [0, 1, 2].map(index => ({
  status: "completed",
  source: { scene_id: `scene_000${index + 1}`, scene_start_time: index * 10, scene_end_time: (index + 1) * 10,
    frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`,
    faces: index < 2 ? [{ face_id: "face_01", character_id: index === 0 ? "character_001" : null, bbox: [100, 80, 200, 300] }] : [],
    dialogue_context: index === 0 ? [{ segment_id: "segment_1", start_time: 1, end_time: 3, text: "Hello from the desert." }] : [] },
  analysis: { visual_summary: ["A person in the desert.", "A distant person.", "An empty desert."][index],
    setting: "Desert", characters: [], subjects: [], objects: [], visible_actions: [], visible_text: [], dialogue_summary: null, limitations: [] },
}))
const video = { video_id: "test", title: "Trailer.mp4", source_path: "source.mp4", has_characters: true }

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem("video-context-studio", JSON.stringify({ autoplay: false }))
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })))
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0))
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id))
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640)
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(360)
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.releasePointerCapture = () => {}
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {})
  vi.stubGlobal("fetch", vi.fn(async (url: string) => ({ ok: true, json: async () => url === "/api/videos"
    ? { videos: [video] } : url.endsWith("characters.json")
      ? { characters: [{ character_id: "character_001", reference_path: "faces/character_001.jpg" }] }
      : { frames: structuredClone(scenes), summary: { completed: 3 } } })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function readyVideo() {
  const node = screen.getByLabelText<HTMLVideoElement>("Source video")
  Object.defineProperty(node, "readyState", { configurable: true, value: 1 })
  Object.defineProperty(node, "duration", { configurable: true, value: 30 })
  fireEvent.loadedMetadata(node)
  return node
}
async function openWorkspace() {
  render(<App />)
  await screen.findByRole("button", { name: "Select Scene 03 at 00:20" })
  return readyVideo()
}
function player(overrides = {}) {
  const onTime = vi.fn(), onMode = vi.fn(), onSelect = vi.fn()
  const props = { video, scenes, scene: scenes[0], mode: "video", boxes: true, autoplay: false, seekRequest: null,
    onMode, onTime, onSelect, onBoxes: vi.fn(), onFace: vi.fn(), ...overrides }
  return { ...render(<VideoPlayer {...props} />), props, onTime, onMode, onSelect }
}

describe("saved media and geometry", () => {
  it("maps original face pixels through both horizontal and vertical letterboxing", () => {
    expect(faceRectangle([100, 80, 200, 300], 1280, 720, 640, 480)).toEqual({ left: 50, top: 100, width: 100, height: 150 })
    expect(faceRectangle([100, 80, 200, 300], 1280, 720, 800, 360)).toEqual({ left: 130, top: 40, width: 100, height: 150 })
    expect(faceRectangle([-20, 80, 120, 300], 1280, 720, 640, 360)?.width).toBe(50)
    expect(faceRectangle([2000, 80, 200, 300], 1280, 720, 640, 360)).toBeNull()
    expect(faceRectangle([100, 80, 200, 300], 0, 0, 640, 360)).toBeNull()
  })
  it("keeps URLs local and rejects traversal and remote references", () => {
    expect(mediaUrl("id", "frames/a b.jpg")).toBe("/data/id/frames/a%20b.jpg")
    for (const path of ["../.env", "frames/../private", "https://example.com/a", "C:\\private", "/source.mp4"]) expect(mediaUrl("id", path)).toBeUndefined()
  })
  it("sorts scenes and finds exact boundaries without skipping across filtered results", () => {
    const sorted = prepareScenes({ frames: [scenes[2], scenes[0], scenes[1]] })
    expect(sceneAtTime(sorted, 9.99)).toBe(scenes[0])
    expect(sceneAtTime(sorted, 10)).toBe(scenes[1])
    expect(sceneAtTime(sorted, 30)).toBe(scenes[2])
    expect(sceneAtTime([], 0)).toBeUndefined()
    expect(() => prepareScenes({ frames: [scenes[0], scenes[0]] })).toThrow(/duplicate/)
  })
  it("selects a visible row near the reading position and ignores rows outside the list", () => {
    expect(nearestVisibleScene([{ id: "hidden", top: -200, bottom: -10 }, { id: "a", top: 0, bottom: 100 },
      { id: "b", top: 300, bottom: 400 }, { id: "below", top: 700, bottom: 800 }], 0, 600)).toBe("b")
    expect(nearestVisibleScene([], 0, 600)).toBeUndefined()
  })
})

describe("player and face inspection", () => {
  it("seeks the real media element as the accessible timeline changes", () => {
    const { onTime, onMode } = player()
    const node = readyVideo()
    fireEvent.keyDown(screen.getByRole("slider", { name: "Video timeline" }), { key: "End" })
    expect(node.currentTime).toBe(30)
    expect(onTime).toHaveBeenCalledWith(30)
    expect(onMode).toHaveBeenCalledWith("video")
  })
  it("applies a scene selection even when metadata arrives after the request", () => {
    player({ scene: scenes[1], seekRequest: { time: 10, serial: 1, play: false } })
    expect(readyVideo().currentTime).toBe(10)
  })
  it("loops the selected scene and lets timeline seeking move the loop to another scene", () => {
    player()
    const node = readyVideo()
    fireEvent.click(screen.getByRole("button", { name: "Loop selected scene" }))
    node.currentTime = 10.2; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBe(0)
    fireEvent.keyDown(screen.getByRole("slider", { name: "Video timeline" }), { key: "End" })
    node.currentTime = 30; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBe(20)
  })
  it("draws a labeled clickable face box after the original image loads", () => {
    const onFace = vi.fn()
    const view = render(<FaceFrame videoId="test" scene={scenes[0]} boxes onFace={onFace} />)
    expect(screen.queryByRole("button", { name: /Filter scenes/ })).toBeNull()
    const img = screen.getByRole("img")
    Object.defineProperty(img, "naturalWidth", { value: 1280 })
    Object.defineProperty(img, "naturalHeight", { value: 720 })
    fireEvent.load(img)
    const box = screen.getByRole("button", { name: "Filter scenes for character_001" })
    expect(box.style.left).toBe("50px"); expect(box.style.top).toBe("40px")
    expect(box.style.width).toBe("100px"); expect(box.style.height).toBe("150px")
    fireEvent.click(box)
    expect(onFace).toHaveBeenCalledWith(scenes[0].source.faces[0])
    view.rerender(<FaceFrame videoId="test" scene={scenes[0]} boxes={false} onFace={onFace} />)
    expect(screen.queryByRole("button")).toBeNull()
  })
  it("pauses the video when Frame mode opens and when the player unmounts", () => {
    const view = player()
    const node = readyVideo()
    view.rerender(<VideoPlayer {...view.props} mode="frame" />)
    expect(node.hidden).toBe(true)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    expect(screen.getByRole("img").getAttribute("src")).toContain("/frames/0.jpg")
    view.unmount()
    expect(node.getAttribute("src")).toBeNull()
  })
})

describe("workspace interactions", () => {
  it("shows live dashboard statistics and deduplicates dialogue shared across scenes", () => {
    const repeated = structuredClone(scenes[1])
    repeated.source.dialogue_context = scenes[0].source.dialogue_context
    render(<SectionCards scenes={[scenes[0], repeated, scenes[2]]} />)
    const card = screen.getByText("Transcript passages").closest('[data-slot="card"]')!
    expect(card.querySelector('[data-slot="card-title"]')?.textContent).toBe("1")
    const matched = screen.getByText("Matched faces").closest('[data-slot="card"]')!
    expect(matched.querySelector('[data-slot="card-title"]')?.textContent).toBe("50%")
    expect(screen.queryByText("Total Revenue")).toBeNull()
  })
  it("pauses playback for the dashboard overview and drills into real character scenes", async () => {
    const node = await openWorkspace()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Hello" } })
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 640, height: 360, top: 0, left: 0, right: 640, bottom: 360 } as DOMRect)
    await userEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
    await screen.findByRole("button", { name: "Explore unknown" })
    expect(screen.getByText("Faces across the video")).toBeTruthy()
    expect(node.hidden).toBe(true)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    expect(document.querySelectorAll("video")).toHaveLength(1)
    await userEvent.click(screen.getByRole("button", { name: "Explore unknown" }))
    await waitFor(() => expect(node.currentTime).toBe(10))
    expect(node.hidden).toBe(false)
    const list = screen.getByLabelText("Scrollable scenes")
    expect(within(list).getAllByRole("button")).toHaveLength(1)
    expect(within(list).getByRole("button", { name: "Select Scene 02 at 00:10" })).toBeTruthy()
  })
  it("uses one persistent player, seeks scene clicks, and follows actual playback", async () => {
    const node = await openWorkspace()
    expect(document.querySelectorAll("video")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Select Scene 02 at 00:10" }))
    expect(node.currentTime).toBe(10)
    expect(screen.getByText("A distant person.", { selector: ".visual-summary" })).toBeTruthy()
    node.currentTime = 21; fireEvent.timeUpdate(node)
    expect(screen.getByRole("button", { name: "Select Scene 03 at 00:20" }).getAttribute("aria-pressed")).toBe("true")
    expect(document.querySelectorAll("video")).toHaveLength(1)
  })
  it("seeks the visible scene on scroll and respects the scroll-preview switch", async () => {
    const node = await openWorkspace()
    const list = screen.getByLabelText("Scrollable scenes")
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue({ top: 0, bottom: 600 } as DOMRect)
    const rows = within(list).getAllByRole("button")
    rows.forEach((row, i) => vi.spyOn(row, "getBoundingClientRect").mockReturnValue({ top: i * 300, bottom: i * 300 + 100 } as DOMRect))
    fireEvent.wheel(list); fireEvent.scroll(list)
    await waitFor(() => expect(node.currentTime).toBe(10))
    fireEvent.click(screen.getByRole("switch", { name: "Preview scenes while scrolling" }))
    fireEvent.click(screen.getByRole("button", { name: "Select Scene 01 at 00:00" }))
    fireEvent.wheel(list); fireEvent.scroll(list)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(node.currentTime).toBe(0)
  })
  it("filters assigned dialogue, anonymous characters, and unidentified faces", async () => {
    await openWorkspace()
    const list = screen.getByLabelText("Scrollable scenes")
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Hello" } })
    expect(within(list).getAllByRole("button")).toHaveLength(1)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } })
    await userEvent.click(screen.getByRole("tab", { name: /^Unidentified/ }))
    expect(within(list).getAllByRole("button")).toHaveLength(1)
    expect(within(list).getByRole("button", { name: "Select Scene 02 at 00:10" })).toBeTruthy()
    await userEvent.click(screen.getByRole("tab", { name: /^All/ }))
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "character_001" } })
    expect(within(list).getAllByRole("button")).toHaveLength(1)
    await userEvent.click(screen.getByRole("tab", { name: "Frame" }))
    expect(screen.getByRole("switch", { name: "Show detected face boxes" }).getAttribute("aria-checked")).toBe("true")
    expect(document.querySelectorAll("video")).toHaveLength(1)
  })
  it("reports unavailable local data without crashing", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500 } as Response)
    render(<App />)
    expect((await screen.findByRole("alert")).textContent).toContain("HTTP 500")
  })
})
