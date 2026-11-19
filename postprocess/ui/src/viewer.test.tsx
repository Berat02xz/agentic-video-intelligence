/** Regression checks for seeking, scrolling, filtering, and original-frame face geometry. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import App from "./App"
import { FaceFrame } from "./components/face-frame"
import { VideoPlayer } from "./components/video-player"
import { Highlight } from "./components/highlight"
import { SectionCards } from "./components/section-cards"
import { CharacterPortrait } from "./components/scene-characters"
import { uploadVideoFile } from "./lib/upload-video"
import { ContextWords } from "./components/context-words"
import { playbackDuration, playbackRanges, positionAtSource, sourceAtPosition } from "./lib/playback"
import { faceRectangle, mediaUrl, nearestVisibleScene, prepareScenes, sceneAtTime, type Scene } from "./lib/video"

vi.mock("./lib/upload-video", () => ({ uploadVideoFile: vi.fn() }))
vi.mock("thinking-orbs", () => ({ ThinkingOrb: () => <canvas aria-hidden="true" /> }))
vi.mock("./lib/extract-project-accent", () => ({ extractProjectAccent: vi.fn().mockResolvedValue(null) }))

const scenes: Scene[] = [0, 1, 2].map(index => ({
  status: "completed",
  source: { scene_id: `scene_000${index + 1}`, scene_start_time: index * 10, scene_end_time: (index + 1) * 10,
    frame_timestamp: index * 10 + 5, frame_path: `frames/${index}.jpg`,
    faces: index < 2 ? [{ face_id: "face_01", character_id: index === 0 ? "character_001" : null, bbox: [100, 80, 200, 300] }] : [],
    dialogue_context: index === 0 ? [{ segment_id: "segment_1", start_time: 1, end_time: 3, text: "Hello from the desert." }] : [] },
  analysis: { visual_summary: ["A person in the desert.", "A distant person.", "An empty desert."][index],
    setting: "Desert", characters: [], subjects: [], objects: index === 1 ? ["Copper bowl"] : [], visible_actions: [], visible_text: [], dialogue_summary: null, limitations: [] },
}))
const video = { video_id: "test", title: "Trailer.mp4", source_path: "source.mp4", has_characters: true }

beforeEach(() => {
  vi.mocked(uploadVideoFile).mockReset()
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
    ? { videos: [video] } : url.endsWith("diagnostics") ? { stages: [{ id: "faces", label: "Face matching", duration_seconds: 3, status: "completed" }], local_processing_seconds: 3, analysis_recording_span_seconds: 10, estimated_cost_usd: .0123, unpriced_attempts: 0, input_tokens: 100, output_tokens: 20, attempts: 3, modes: ["immediate"], model: "fixture-model" } : url.endsWith("characters.json")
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
  await screen.findByRole("button", { name: "Jump to Scene 03" })
  fireEvent.click(screen.getByRole("button", { name: "Browse scenes" }))
  await screen.findByRole("button", { name: "Select Scene 03 at 00:20" })
  return readyVideo()
}
function player(overrides = {}) {
  const onTime = vi.fn(), onMode = vi.fn(), onSelect = vi.fn()
  const props = { video, scenes, scene: scenes[0], mode: "video", autoplay: false, seekRequest: null,
    onMode, onTime, onSelect, onFace: vi.fn(), ...overrides }
  return { ...render(<VideoPlayer {...props} />), props, onTime, onMode, onSelect }
}

describe("character portraits and timeline", () => {
  it("falls back from an unavailable saved portrait to its face crop, then to a placeholder", () => {
    render(<CharacterPortrait person={{ key: "character_001", characterId: "character_001", face: scenes[0].source.faces[0] }} scene={scenes[0]} videoId="test" references={new Map([["character_001", "faces/missing.jpg"]])} />)
    fireEvent.error(screen.getByRole("img"))
    expect(screen.getByRole("img").getAttribute("src")).toContain("frames/0.jpg")
    fireEvent.error(screen.getByRole("img"))
    expect(screen.queryByRole("img")).toBeNull()
    expect(document.querySelector(".character-portrait svg")).toBeTruthy()
  })
  it("keeps timeline thumbnails free of avatars while context portraits still filter scenes", async () => {
    const node = await openWorkspace()
    const timeline = screen.getByLabelText("Scene thumbnails")
    expect(within(timeline).getAllByRole("button")).toHaveLength(3)
    expect(timeline.querySelector(".character-portrait, .character-cluster")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Explore character_001" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
    expect(within(timeline).getByRole("button", { name: "Jump to Scene 01" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(3))
    expect(screen.getByLabelText("Source video")).toBe(node)
  })
})

describe("searchable context words", () => {
  it("preserves punctuation, Unicode, contractions, and compound words", async () => {
    const onSearch = vi.fn()
    const text = "Hello, moon-lit world's café 42!"
    const view = render(<ContextWords text={text} onSearch={onSearch} />)
    expect(view.container.textContent).toBe(text)
    expect(screen.getAllByRole("button")).toHaveLength(5)
    await userEvent.click(screen.getByRole("button", { name: "Search scenes for moon-lit" }))
    expect(onSearch).toHaveBeenLastCalledWith("moon-lit")
    await userEvent.click(screen.getByRole("button", { name: "Search scenes for café" }))
    expect(onSearch).toHaveBeenLastCalledWith("café")
  })
  it("preserves phrase highlighting across words and escapes markup", () => {
    const text = '<img src=x> Warm sunlight [test].'
    const view = render(<ContextWords text={text} query="warm sunlight" onSearch={vi.fn()} />)
    expect(view.container.textContent).toBe(text)
    expect(view.container.querySelector("img")).toBeNull()
    expect([...view.container.querySelectorAll("mark")].map(node => node.textContent).join("")).toBe("Warm sunlight")
    view.rerender(<ContextWords text={text} query="[test]" onSearch={vi.fn()} />)
    expect([...view.container.querySelectorAll("mark")].map(node => node.textContent).join("")).toBe("[test]")
  })
  it("supports keyboard activation without adding punctuation to the search", async () => {
    const onSearch = vi.fn()
    render(<ContextWords text="Desert." onSearch={onSearch} />)
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Search scenes for Desert" }))
    await userEvent.keyboard("{Enter}")
    expect(onSearch).toHaveBeenCalledExactlyOnceWith("Desert")
  })
})

describe("saved media and geometry", () => {
  it("maps original face pixels through both horizontal and vertical letterboxing", () => {
    expect(faceRectangle([100, 80, 200, 300], 1280, 720, 640, 480)).toEqual({ left: 50, top: 100, width: 100, height: 150 })
    expect(faceRectangle([100, 80, 200, 300], 1280, 720, 800, 360)).toEqual({ left: 130, top: 40, width: 100, height: 150 })
    expect(faceRectangle([-20, 80, 120, 300], 1280, 720, 640, 360)?.width).toBe(50)
    expect(faceRectangle([2000, 80, 200, 300], 1280, 720, 640, 360)).toBeNull()
    expect(faceRectangle([100, 80, 200, 300], 0, 0, 640, 360)).toBeNull()
  })
  it("maps face boxes through the same fill and zoom as the video", () => {
    const rect = faceRectangle([500, 200, 200, 300], 1280, 720, 640, 480, "cover", 1.18)!
    expect(rect.left).toBeCloseTo(209.8667)
    expect(rect.top).toBeCloseTo(114.1333)
    expect(rect.width).toBeCloseTo(157.3333)
    expect(rect.height).toBeCloseTo(236)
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
  it("autoplays only once and never restarts a paused video on mode, queue, or metadata changes", () => {
    const view = player({ autoplay: true })
    const node = readyVideo()
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }))
    play.mockClear()
    for (const mode of ["inactive", "video", "frame", "video"]) view.rerender(<VideoPlayer {...view.props} mode={mode} />)
    view.rerender(<VideoPlayer {...view.props} timelineScenes={[scenes[1]]} />)
    fireEvent.loadedMetadata(node)
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it("ignores a delayed play event and promise after a panel has paused playback", async () => {
    let finish!: () => void
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
    const view = player()
    const node = readyVideo()
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    view.rerender(<VideoPlayer {...view.props} mode="inactive" />)
    view.rerender(<VideoPlayer {...view.props} mode="video" />)
    fireEvent.play(node)
    await act(async () => { finish(); await Promise.resolve() })
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
  })
  it("starts playback from a saved frame only when Play is explicitly pressed", () => {
    const view = player({ mode: "frame", autoplay: true })
    const node = readyVideo()
    view.rerender(<VideoPlayer {...view.props} mode="video" />)
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    view.rerender(<VideoPlayer {...view.props} mode="frame" />)
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    expect(view.onMode).toHaveBeenCalledWith("video")
    view.rerender(<VideoPlayer {...view.props} mode="video" />)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1)
    expect(node.hidden).toBe(false)
  })
  it("stays paused after returning to a visible tab and after a late ended event", () => {
    player({ autoplay: true, loopSceneId: scenes[0].source.scene_id })
    const node = readyVideo()
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    play.mockClear()
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    fireEvent(document, new Event("visibilitychange"))
    Object.defineProperty(document, "hidden", { configurable: true, value: false })
    fireEvent(document, new Event("visibilitychange"))
    fireEvent.ended(node)
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it("uses the thumbnail timeline without a duplicate seek control", () => {
    player()
    readyVideo()
    expect(screen.queryByRole("slider", { name: "Video timeline" })).toBeNull()
  })
  it("applies a scene selection even when metadata arrives after the request", () => {
    player({ scene: scenes[1], seekRequest: { time: 10, serial: 1, play: false } })
    expect(readyVideo().currentTime).toBe(10)
  })
  it("keeps playback controls minimal and stops at the end", () => {
    player()
    const node = readyVideo()
    for (const name of ["Loop selected scene", "Fullscreen media", "Previous scene", "Next scene"]) {
      expect(screen.queryByRole("button", { name })).toBeNull()
    }
    expect(screen.queryByRole("combobox", { name: "Playback speed" })).toBeNull()
    fireEvent.play(node)
    expect(screen.getByRole("button", { name: "Pause video" })).toBeTruthy()
    fireEvent.ended(node)
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it("plays only the visible queue, skips gaps, and stops after its last scene", () => {
    player({ timelineScenes: [scenes[0], scenes[2]] })
    const node = readyVideo()
    expect(document.querySelector(".transport-row > span")?.textContent).toContain("00:20")
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    node.currentTime = 10; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBe(20)
    node.currentTime = 30; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBeCloseTo(30, 3)
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it.each([
    { label: "adjacent scenes without seeking", queue: scenes, target: null },
    { label: "a filtered gap with one necessary seek", queue: [scenes[0], scenes[2]], target: 20 },
  ])("crosses $label at the scheduled boundary", ({ queue, target }) => {
    vi.useFakeTimers()
    vi.stubGlobal("requestAnimationFrame", () => 0)
    vi.stubGlobal("cancelAnimationFrame", () => {})
    const view = player({ timelineScenes: queue })
    try {
      const node = readyVideo()
      node.currentTime = 9.99
      fireEvent.play(node)
      // The native media clock can advance past the boundary before the timer runs.
      node.currentTime = 10.004
      const seek = vi.spyOn(node, "currentTime", "set")
      act(() => { vi.advanceTimersByTime(20) })
      if (target === null) {
        expect(seek).not.toHaveBeenCalled()
        expect(node.currentTime).toBe(10.004)
        expect(view.onTime).toHaveBeenLastCalledWith(10.004)
      } else {
        expect(seek).toHaveBeenCalledExactlyOnceWith(target)
      }
      seek.mockRestore()
    } finally {
      view.unmount()
      vi.useRealTimers()
    }
  })
  it("loops the pinned scene without advancing through other scenes", () => {
    player({ loopSceneId: scenes[1].source.scene_id })
    const node = readyVideo()
    expect(node.currentTime).toBe(10)
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    node.currentTime = 20; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBe(10)
    expect(screen.getByRole("button", { name: "Pause video" })).toBeTruthy()
  })
  it("keeps a final-scene loop running when the browser emits pause before ended", () => {
    player({ loopSceneId: scenes[2].source.scene_id })
    const node = readyVideo()
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    play.mockClear()
    node.currentTime = 30
    Object.defineProperty(node, "ended", { configurable: true, value: true })
    fireEvent.pause(node)
    fireEvent.ended(node)
    expect(node.currentTime).toBe(20)
    expect(play).toHaveBeenCalledTimes(1)
  })
  it("toggles playback with Space without intercepting spaces typed in search", () => {
    player()
    render(<input type="search" aria-label="Shortcut test search" />)
    readyVideo()
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    fireEvent.keyDown(document, { key: " ", code: "Space" })
    expect(screen.getByRole("button", { name: "Pause video" })).toBeTruthy()
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: " ", code: "Space", repeat: true })
    expect(play).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(document, { key: " ", code: "Space" })
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: " ", code: "Space" })
    expect(play).toHaveBeenCalledTimes(1)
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
  it("filters from the character web, clears filters, and keeps Space from playing behind it", async () => {
    await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Filter characters" }))
    const web = await screen.findByRole("dialog", { name: "Characters" })
    expect(within(web).getByRole("button", { name: "Show all 1 characters" }).textContent).toContain("1")
    fireEvent.keyDown(web, { key: " ", code: "Space" })
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    const word = within(web).getByRole("button", { name: "Filter Character 1, 1 scene" })
    expect(within(word).getByRole("img").getAttribute("src")).toContain("faces/character_001.jpg")
    expect(word.textContent).toBe("1")
    fireEvent.click(word)
    const timeline = screen.getByLabelText("Scene thumbnails")
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
    expect(word.getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(word)
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(3))
    fireEvent.click(within(web).getByRole("button", { name: "Filter unidentified characters, 1 appearances" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
    expect(within(timeline).getByRole("button", { name: "Jump to Scene 02" })).toBeTruthy()
    fireEvent.click(within(web).getByRole("button", { name: "Show all 1 characters" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(3))
    fireEvent.keyDown(web, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Characters" })).toBeNull())
  })
  it("does not restart paused autoplay when navigation panels are toggled or dismissed", async () => {
    localStorage.setItem("video-context-studio", JSON.stringify({ autoplay: true }))
    await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Pause video" }))
    const play = vi.mocked(HTMLMediaElement.prototype.play)
    play.mockClear()
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
      fireEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
      fireEvent.click(screen.getByRole("button", { name: "Browse scenes" }))
      fireEvent.click(screen.getByRole("button", { name: "Browse scenes" }))
      fireEvent.click(screen.getByRole("button", { name: "Toggle saved frame" }))
      fireEvent.click(screen.getByRole("button", { name: "Toggle saved frame" }))
    }
    fireEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
    fireEvent.keyDown(document, { key: "Escape" })
    expect(play).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it("expands the project pill in place and dismisses it with Escape or an outside click", async () => {
    await openWorkspace()
    const trigger = screen.getByRole("button", { name: "Select project" })
    fireEvent.click(trigger)
    const projects = screen.getByRole("region", { name: "Projects" })
    expect(projects.closest(".project-pill")).toBe(trigger.closest(".project-pill"))
    fireEvent.keyDown(document, { key: " ", code: "Space" })
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: "Escape" })
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(trigger)
    expect(screen.queryByRole("region", { name: "Projects" })).toBeNull()
    fireEvent.click(trigger)
    fireEvent.pointerDown(screen.getByLabelText("Scene summary"))
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
  })
  it("moves the playhead between native time updates without rendering the workspace each frame", async () => {
    let serial = 0
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial })
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
    const node = await openWorkspace()
    let paused = false
    Object.defineProperty(node, "paused", { configurable: true, get: () => paused })
    fireEvent.play(node)
    const marker = document.querySelector<HTMLElement>(".strip-playhead")!
    const initial = marker.style.transform
    const counter = screen.getByLabelText("Playback time").textContent
    const step = () => { const callbacks = [...frames.values()]; frames.clear(); act(() => { callbacks.forEach(callback => callback(performance.now())) }) }
    node.currentTime = 2; step()
    expect(marker.style.transform).not.toBe(initial)
    const afterFirstFrame = marker.style.transform
    node.currentTime = 2.016; step()
    expect(marker.style.transform).not.toBe(afterFirstFrame)
    expect(screen.getByLabelText("Playback time").textContent).toBe(counter)
    expect(marker.dataset.playing).toBe("true")
    paused = true; fireEvent.pause(node)
    expect(frames.size).toBe(0)
    expect(marker.dataset.playing).toBe("false")
    const pausedPosition = marker.style.transform
    step()
    expect(marker.style.transform).toBe(pausedPosition)
    cleanup()
    expect(frames.size).toBe(0)
  })
  it("pauses the playhead clock for buffering and seeking, resumes, and cancels it on unmount", async () => {
    let serial = 0
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(++serial, callback); return serial })
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id))
    const node = await openWorkspace()
    Object.defineProperty(node, "paused", { configurable: true, value: false })
    fireEvent.play(node)
    const marker = document.querySelector<HTMLElement>(".strip-playhead")!
    fireEvent.waiting(node)
    expect(marker.dataset.playing).toBe("false")
    fireEvent.playing(node)
    expect(marker.dataset.playing).toBe("true")
    fireEvent.seeking(node)
    expect(marker.dataset.playing).toBe("false")
    node.currentTime = 4; fireEvent.seeked(node)
    expect(marker.dataset.playing).toBe("true")
    expect(marker.style.transform).toBe(`translate3d(${marker.parentElement!.clientWidth * .4}px, 0, 0)`)
    cleanup()
    expect(frames.size).toBe(0)
  })
  it("uses context words as the shared search while preserving character filters", async () => {
    const node = await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Explore character_001" }))
    const summary = screen.getByLabelText("Scene summary")
    fireEvent.click(within(summary).getByRole("button", { name: "Search scenes for desert" }))
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("desert")
    const timeline = screen.getByLabelText("Scene thumbnails")
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
    expect(within(timeline).getByRole("button", { name: "Jump to Scene 01" })).toBeTruthy()
    expect(summary.querySelector("mark")?.textContent).toBe("desert")
    expect(screen.getByLabelText("Source video")).toBe(node)
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(3))
    fireEvent.click(within(screen.getByLabelText("Scene dialogue")).getByRole("button", { name: "Search scenes for Hello" }))
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("Hello")
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
  })
  it("puts play inside centered search, time on the left, and working audio/frame controls on the right", async () => {
    const node = await openWorkspace()
    const searchBar = screen.getByRole("search", { name: "Search saved video context" })
    expect(within(searchBar).getByRole("button", { name: "Play video" })).toBeTruthy()
    expect(within(searchBar).queryByLabelText("Playback time")).toBeNull()
    expect(screen.getByLabelText("Playback time").closest(".footer-time")).toBeTruthy()
    expect(document.querySelector(".transport-row")).toBeNull()
    const audio = screen.getByRole("button", { name: "Enable audio" })
    const frame = screen.getByRole("button", { name: "Toggle saved frame" })
    expect(audio.closest(".footer-actions")).toBeTruthy()
    expect(frame.closest(".footer-actions")).toBeTruthy()
    fireEvent.click(audio)
    expect(node.muted).toBe(false)
    fireEvent.click(within(searchBar).getByRole("button", { name: "Play video" }))
    expect(within(searchBar).getByRole("button", { name: "Pause video" })).toBeTruthy()
    fireEvent.click(frame)
    expect(node.hidden).toBe(true)
    expect(within(searchBar).getByRole("button", { name: "Play video" })).toBeTruthy()
    fireEvent.click(frame)
    expect(node.hidden).toBe(false)
  })
  it("renames a project without resetting playback or clearing its search", async () => {
    const node = await openWorkspace()
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "desert" } })
    node.currentTime = 4; fireEvent.timeUpdate(node)
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (url, options) => options?.method === "PATCH"
      ? { ok: true, json: async () => ({ project_name: "Desert study" }) } as Response : originalFetch(url, options))
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    fireEvent.click(await screen.findByRole("button", { name: "Rename project" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Project name" }), { target: { value: "Desert study" } })
    fireEvent.click(screen.getByRole("button", { name: "Save project name" }))
    await screen.findByRole("button", { name: "Open Desert study" })
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("desert")
    expect(screen.getByLabelText("Source video")).toBe(node)
    expect(node.currentTime).toBe(4)
    expect(fetch).toHaveBeenCalledWith("/api/videos/test", expect.objectContaining({ method: "PATCH", body: JSON.stringify({ project_name: "Desert study" }) }))
  })
  it("keeps the name editor open and reports a failed save", async () => {
    await openWorkspace()
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: "Could not save the project name." }) } as Response)
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    fireEvent.click(await screen.findByRole("button", { name: "Rename project" }))
    fireEvent.click(screen.getByRole("button", { name: "Save project name" }))
    expect((await screen.findByRole("alert")).textContent).toContain("Could not save the project name.")
    expect(screen.getByRole("textbox", { name: "Project name" })).toBeTruthy()
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Project name" }), { key: "Escape" })
    expect(screen.queryByRole("textbox", { name: "Project name" })).toBeNull()
  })
  it("uploads a playable project, then switches back to saved analysis", async () => {
    await openWorkspace()
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const uploaded = { video_id: "new-video", title: "New film.mp4", source_path: "source.mp4", has_characters: false, has_analysis: false }
    vi.mocked(uploadVideoFile).mockResolvedValue(uploaded)
    const file = new File(["video bytes"], "New film.mp4", { type: "video/mp4" })
    await userEvent.upload(screen.getByLabelText("Choose video file"), file)
    await waitFor(() => expect(screen.getByRole("button", { name: "Select project" }).textContent).toContain("New film"))
    const node = readyVideo()
    expect(screen.queryByRole("button", { name: "Play video" })).toBeNull()
    expect(node.autoplay).toBe(true)
    expect(node.muted).toBe(true)
    expect(node.loop).toBe(true)
    expect(node.getAttribute("src")).toContain("/new-video/source.mp4")
    expect(screen.queryByLabelText("Scene summary")).toBeNull()
    expect(screen.queryByText("Video imported")).toBeNull()
    expect(screen.queryByText(/You can watch while we prepare/)).toBeNull()
    expect(screen.getByRole<HTMLInputElement>("searchbox").disabled).toBe(true)
    expect(screen.queryByRole("button", { name: "Toggle saved frame" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Scene timeline" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
    await screen.findByLabelText("Analysis statistics")
    expect(screen.getByLabelText("Source video")).toBe(node)
    fireEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
    await userEvent.click(screen.getByRole("button", { name: "Select project" }))
    expect(screen.getByRole("button", { name: "Detect scenes" })).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Open Trailer" }))
    await screen.findByLabelText("Scene summary")
    expect(screen.getByRole<HTMLInputElement>("searchbox").disabled).toBe(false)
    expect(screen.getByLabelText("Source video").getAttribute("src")).toContain("/test/source.mp4")
    expect(uploadVideoFile).toHaveBeenCalledWith(file, expect.any(Function))
  })
  it("starts a previously saved upload and shows its real API frame progress", async () => {
    const imported = { ...video, has_analysis: false, has_characters: false }
    const processing = { status: "running", phase: "analysis", label: "Analyzing scenes", done: 3, total: 20, progress: .15 }
    vi.mocked(fetch).mockImplementation(async (url, init) => ({ ok: true, json: async () => url === "/api/videos"
      ? { videos: [imported] } : String(url).endsWith("/process") && init?.method === "POST"
      ? { processing } : { processing, video: imported } } as Response))
    render(<App />)
    await screen.findByRole("button", { name: "Select project" })
    await waitFor(() => expect(screen.getByRole("button", { name: "Select project" }).textContent).toContain("Trailer"))
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    fireEvent.click(screen.getByRole("button", { name: "Detect scenes" }))
    await screen.findByText("Analyzing scenes")
    expect(screen.getByText("3 / 20")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("15")
    expect(screen.queryByText("Video imported")).toBeNull()
    expect(fetch).toHaveBeenCalledWith("/api/videos/test/process", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage: "scenes" }) })
  })
  it("reports a failed upload and keeps the current project playable", async () => {
    const node = await openWorkspace()
    vi.mocked(uploadVideoFile).mockRejectedValue(new Error("Upload failed. Try again."))
    await userEvent.upload(screen.getByLabelText("Choose video file"), new File(["video"], "retry.mp4", { type: "video/mp4" }))
    expect((await screen.findByRole("alert")).textContent).toContain("Upload failed. Try again.")
    expect(screen.getByLabelText("Source video")).toBe(node)
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Upload video" }).disabled).toBe(false)
  })
  it("reveals extracted frames and controls as soon as the local scene stage finishes", async () => {
    let framesReady = false
    const imported = { ...video, has_analysis: false, has_characters: false, has_scenes: false,
      processing: { status: "running", phase: "frames", label: "Extracting frames", progress: .5, scene_count: 3 } }
    const prepared = scenes.map(scene => ({ source: scene.source, status: "prepared" }))
    vi.mocked(fetch).mockImplementation(async (url) => ({ ok: true, json: async () => url === "/api/videos"
      ? { videos: [imported] } : String(url).endsWith("/scenes") ? { frames: prepared }
      : { processing: { ...imported.processing, status: framesReady ? "waiting" : "running", phase: framesReady ? "scenes" : "frames", label: framesReady ? "Scenes ready" : "Extracting frames", next_stage: "transcription" }, video: { ...imported, has_scenes: framesReady } } } as Response))
    render(<App />)
    await screen.findByLabelText("Video preparation background")
    expect(screen.queryByRole("searchbox")).toBeNull()
    framesReady = true
    await screen.findByRole("button", { name: "Jump to Scene 03" }, { timeout: 2500 })
    expect(screen.queryByLabelText("Video preparation background")).toBeNull()
    expect(screen.getByRole<HTMLInputElement>("searchbox").disabled).toBe(false)
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Toggle saved frame" })).toBeTruthy()
    expect(screen.queryByLabelText("Scene summary")).toBeNull()
  })
  it("previews status-bar states from Admin without starting processing", async () => {
    await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Admin" }))
    const admin = screen.getByRole("region", { name: "Admin tools" })
    fireEvent.click(screen.getByRole("radio", { name: /Flex/i }))
    await waitFor(() => expect(localStorage.getItem("video-context-studio")).toContain('"serviceTier":"flex"'))
    fireEvent.change(within(admin).getByLabelText("Status preview"), { target: { value: "transcription" } })
    expect(within(screen.getByRole("group", { name: "Project processing status" })).getByText("Transcribing audio")).toBeTruthy()
    fireEvent.change(within(admin).getByLabelText("Preview progress"), { target: { value: "80" } })
    expect(screen.getByText("256 transcripts")).toBeTruthy()
    fireEvent.change(within(admin).getByLabelText("Status preview"), { target: { value: "empty" } })
    expect(screen.getByRole("searchbox").getAttribute("value")).toBe("nomatch")
    expect(screen.getByText("0 / 3")).toBeTruthy()
    expect(vi.mocked(fetch).mock.calls.some(([, options]) => options?.method === "POST")).toBe(false)
  })
  it("shows snapshot statistics and deduplicates shared dialogue", () => {
    const repeated = structuredClone(scenes[1])
    repeated.source.dialogue_context = scenes[0].source.dialogue_context
    render(<SectionCards scenes={[scenes[0], repeated, scenes[2]]} />)
    const card = screen.getByText("Transcript passages").closest('[data-slot="card"]')!
    expect(card.querySelector('[data-slot="card-title"]')?.textContent).toBe("1")
    const matched = screen.getByText("Matched faces").closest('[data-slot="card"]')!
    expect(matched.querySelector('[data-slot="card-title"]')?.textContent).toBe("50%")
  })
  it("filters the timeline from player search, seeks a match, and restores scenes when cleared", async () => {
    const node = await openWorkspace()
    const timeline = screen.getByLabelText("Scene thumbnails")
    const search = screen.getByRole("searchbox", { name: "Search video" })
    expect(search.closest(".workspace-footer")).toBeTruthy()
    expect(timeline.closest(".canvas-frame")).toBeNull()
    expect(search.closest(".canvas-frame")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Play video" }).closest(".workspace-footer")).toBeTruthy()
    expect(timeline.querySelector(".filmstrip-number, .filmstrip-time")).toBeNull()
    fireEvent.change(search, { target: { value: "bowl" } })
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1))
    expect(within(timeline).getByRole("button", { name: "Jump to Scene 02" })).toBeTruthy()
    const match = within(timeline).getByRole("button", { name: "Jump to Scene 02" })
    expect(match.querySelector("img")?.getAttribute("src")).toContain("frames/1.jpg")
    expect(match.textContent).toBe("")
    expect(match.querySelector(".timeline-match")).toBeNull()
    expect(node.currentTime).toBe(10)
    await waitFor(() => expect(screen.getByLabelText("Objects").querySelector("mark")?.textContent).toBe("bowl"))
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }))
    await waitFor(() => expect(within(timeline).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(3))
    expect(document.querySelectorAll("video")).toHaveLength(1)
  })
  it("highlights dialogue case-insensitively and treats search as literal text", async () => {
    await openWorkspace()
    const search = screen.getByRole("searchbox")
    fireEvent.change(search, { target: { value: "HELLO" } })
    await waitFor(() => expect(screen.getByLabelText("Scene dialogue").querySelector("mark")?.textContent).toBe("Hello"))
    fireEvent.change(search, { target: { value: "objects" } })
    await waitFor(() => expect(within(screen.getByLabelText("Scene thumbnails")).queryAllByRole("button", { name: /^Jump to/ })).toHaveLength(0))
    expect(screen.getAllByText("No matching scenes").length).toBeGreaterThan(0)
    fireEvent.change(search, { target: { value: "[" } })
    expect(screen.getByRole("searchbox").getAttribute("value")).toBe("[")
  })
  it("only mounts raw JSON highlighting when its native disclosure is opened", async () => {
    await openWorkspace()
    const details = document.querySelector<HTMLDetailsElement>(".scene-raw")!
    expect(details.querySelector("pre")).toBeNull()
    details.open = true; fireEvent(details, new Event("toggle"))
    await waitFor(() => expect(details.querySelector("pre")?.textContent).toContain("scene_0001"))
    details.open = false; fireEvent(details, new Event("toggle"))
    await waitFor(() => expect(details.querySelector("pre")).toBeNull())
  })
  it("pins a double-clicked thumbnail and clears its loop on another scene click", async () => {
    const node = await openWorkspace()
    const second = screen.getByRole("button", { name: "Jump to Scene 02" })
    fireEvent.doubleClick(second)
    expect(second.getAttribute("data-looped")).toBe("true")
    expect(node.currentTime).toBe(10)
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    node.currentTime = 20; fireEvent.timeUpdate(node)
    expect(node.currentTime).toBe(10)
    fireEvent.click(screen.getByRole("button", { name: "Jump to Scene 03" }))
    expect(second.getAttribute("data-looped")).toBe("false")
    expect(node.currentTime).toBe(20)
    node.currentTime = 30; fireEvent.timeUpdate(node)
    expect(screen.getByRole("button", { name: "Play video" })).toBeTruthy()
  })
  it("pauses an empty timeline and clears a loop removed by search", async () => {
    await openWorkspace()
    fireEvent.doubleClick(screen.getByRole("button", { name: "Jump to Scene 02" }))
    fireEvent.click(screen.getByRole("button", { name: "Play video" }))
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "no_matching_moment" } })
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Play video" }).disabled).toBe(true))
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Jump to Scene 02" }).getAttribute("data-looped")).toBe("false"))
  })
  it("keeps the scenes panel simple and never seeks from scrolling", async () => {
    const node = await openWorkspace()
    const panel = screen.getByLabelText("Scene inspector")
    expect(within(panel).queryByRole("heading")).toBeNull()
    expect(within(panel).queryByRole("button", { name: "Close inspector" })).toBeNull()
    expect(panel.querySelector(".scene-browser-footer")).toBeNull()
    for (const frame of within(panel).getAllByRole("button", { name: /^Select Scene/ })) {
      expect(frame.textContent).toBe("")
      expect(within(frame).getByRole("img")).toBeTruthy()
    }
    expect(within(panel).queryByRole("searchbox")).toBeNull()
    expect(within(panel).queryByRole("switch")).toBeNull()
    expect(screen.queryByText("Find a moment")).toBeNull()
    expect(screen.queryByRole("button", { name: "Show current scene in list" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Inspect current scene evidence" })).toBeNull()
    fireEvent.scroll(screen.getByLabelText("Scrollable scenes"))
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(node.currentTime).toBe(0)
    fireEvent.click(screen.getByRole("button", { name: "Select Scene 02 at 00:10" }))
    expect(node.currentTime).toBe(10)
  })
  it("uses one frame toggle with face boxes always enabled", async () => {
    const node = await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Toggle saved frame" }))
    expect(node.hidden).toBe(true)
    expect(screen.queryByRole("button", { name: "Toggle face boxes" })).toBeNull()
    const image = document.querySelector<HTMLImageElement>(".media-stage .face-frame img")!
    Object.defineProperty(image, "naturalWidth", { value: 1280 })
    Object.defineProperty(image, "naturalHeight", { value: 720 })
    fireEvent.load(image)
    expect(screen.getByRole("button", { name: "Filter scenes for character_001" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Toggle saved frame" }))
    expect(node.hidden).toBe(false)
  })
  it("shows portraits, conditional scene detail groups, and no empty dialogue", async () => {
    await openWorkspace()
    const presence = screen.getByLabelText("People in current scene")
    expect(within(presence).getByRole("img").getAttribute("src")).toContain("faces/character_001.jpg")
    expect(presence.querySelector(".character-identity-label")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Select Scene 02 at 00:10" }))
    await waitFor(() => expect(within(screen.getByLabelText("People in current scene")).getByRole("img").getAttribute("src")).toContain("frames/1.jpg"))
    const crop = within(screen.getByLabelText("People in current scene")).getByRole("img")
    Object.defineProperty(crop, "naturalWidth", { value: 1280 }); Object.defineProperty(crop, "naturalHeight", { value: 720 }); fireEvent.load(crop)
    expect(crop.style.width).not.toBe("")
    await waitFor(() => expect(screen.queryByLabelText("Scene dialogue")).toBeNull())
    fireEvent.click(screen.getByRole("button", { name: "Select Scene 03 at 00:20" }))
    await waitFor(() => expect(screen.queryByLabelText("People in current scene")).toBeNull())
    expect(screen.queryByLabelText("People evidence")).toBeNull()
  })
  it("shows scene, characters and dialogue in separate context cards", async () => {
    await openWorkspace()
    const summary = screen.getByLabelText("Scene summary")
    const people = screen.getByLabelText("People evidence")
    const dialogue = screen.getByLabelText("Scene dialogue")
    expect(summary.classList.contains("context-card")).toBe(true)
    expect(people.classList.contains("context-card")).toBe(true)
    expect(dialogue.classList.contains("context-card")).toBe(true)
    expect(screen.getByLabelText("People in current scene").closest(".scene-info")).toBeTruthy()
    expect(summary).not.toBe(people)
    expect(people).not.toBe(dialogue)
  })
  it("does not leave context cards hidden after a rapid return to the original scene", async () => {
    await openWorkspace()
    fireEvent.click(screen.getByRole("button", { name: "Jump to Scene 02" }))
    fireEvent.click(screen.getByRole("button", { name: "Jump to Scene 01" }))
    await waitFor(() => expect(screen.getByLabelText("Current scene info").getAttribute("data-changing")).toBe("false"))
    expect(screen.getByLabelText("Scene summary").textContent).toContain("A person in the desert.")
  })
  it("shows processing measurements instead of the face chart and filters character scenes", async () => {
    const node = await openWorkspace()
    await userEvent.click(screen.getByRole("button", { name: "Analysis overview" }))
    await screen.findByText("$0.0123")
    expect(screen.queryByRole("button", { name: "Close analysis overview" })).toBeNull()
    expect(screen.getByText("API recording span")).toBeTruthy()
    expect(screen.queryByText("Faces across the video")).toBeNull()
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Explore unknown" }))
    await waitFor(() => expect(node.currentTime).toBe(10))
    expect(within(screen.getByLabelText("Scene thumbnails")).getAllByRole("button", { name: /^Jump to/ })).toHaveLength(1)
  })
  it("focuses the player search with slash and clears filters using Escape", async () => {
    await openWorkspace()
    fireEvent.keyDown(document, { key: "/" })
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("searchbox")))
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "desert" } })
    fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Escape" })
    expect(screen.getByRole<HTMLInputElement>("searchbox").value).toBe("")
  })
  it("escapes markup and literal metacharacters when highlighting", () => {
    const view = render(<Highlight text={'<img src=x> [test]'} query="[test]" />)
    expect(view.container.querySelector("img")).toBeNull()
    expect(view.container.querySelector("mark")?.textContent).toBe("[test]")
  })
  it("reports unavailable local data without crashing", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500 } as Response)
    render(<App />)
    expect((await screen.findByRole("alert")).textContent).toContain("HTTP 500")
  })
})

describe("visible timeline positions", () => {
  it("maps the combined timeline across non-contiguous source scenes", () => {
    const queue = playbackRanges([scenes[0], scenes[2]])
    expect(playbackDuration(queue)).toBe(20)
    expect(sourceAtPosition(queue, 10)).toBe(20)
    expect(sourceAtPosition(queue, 15)).toBe(25)
    expect(positionAtSource(queue, 25)).toBe(15)
    expect(positionAtSource(queue, 15)).toBe(10)
    expect(sourceAtPosition([], 0)).toBeNull()
  })
})
