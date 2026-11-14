import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useProjectAccent } from "./use-project-accent"
import { extractProjectAccent } from "@/lib/extract-project-accent"
import { projectAccentPlan } from "@/lib/project-accent"
import type { AccentTheme, Scene, Video } from "@/lib/video"

vi.mock("@/lib/extract-project-accent", () => ({ extractProjectAccent: vi.fn() }))
const scenes: Scene[] = Array.from({ length: 20 }, (_, index) => ({ status: "completed", source: { scene_id: `${index}`,
  scene_start_time: index, scene_end_time: index + 1, frame_timestamp: index + .5, frame_path: `frames/${index}.jpg`, faces: [], dialogue_context: [] } }))
const video: Video = { video_id: "a", title: "A", source_path: null, has_characters: false }
const theme = (color: string): AccentTheme => ({ color, sample_count: 20, source_key: projectAccentPlan(video, scenes).sourceKey })
beforeEach(() => { localStorage.clear(); vi.mocked(extractProjectAccent).mockReset() })
afterEach(cleanup)

describe("project accent lifecycle", () => {
  it("extracts once, saves the complete result, and stays stable across ordinary project updates", async () => {
    vi.mocked(extractProjectAccent).mockResolvedValue(theme("#80d897"))
    const save = vi.fn().mockResolvedValue(undefined)
    const hook = renderHook(({ project }) => useProjectAccent(project, scenes, true, save), { initialProps: { project: video } })
    await waitFor(() => expect(save).toHaveBeenCalledWith("a", theme("#80d897"), expect.any(AbortSignal)))
    hook.rerender({ project: { ...video, project_name: "Renamed" } })
    expect(extractProjectAccent).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#80d897")
  })
  it("restores a saved accent immediately without extracting any frames", () => {
    const save = vi.fn()
    renderHook(() => useProjectAccent({ ...video, accent_theme: theme("#e1b36d") }, scenes, true, save))
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#e1b36d")
    expect(extractProjectAccent).not.toHaveBeenCalled(); expect(save).not.toHaveBeenCalled()
  })
  it("cancels old extraction and cannot paint or save another project's late result", async () => {
    let resolve!: (value: AccentTheme) => void
    vi.mocked(extractProjectAccent).mockImplementationOnce(() => new Promise(done => { resolve = done }))
    const save = vi.fn()
    const hook = renderHook(({ project }: { project: Video }) => useProjectAccent(project, scenes, true, save), { initialProps: { project: video } })
    const signal = vi.mocked(extractProjectAccent).mock.calls[0][2]
    hook.rerender({ project: { ...video, video_id: "b", accent_theme: theme("#91b0ef") } })
    await act(async () => { resolve(theme("#ef9191")); await Promise.resolve() })
    expect(signal.aborted).toBe(true)
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#91b0ef")
    expect(save).not.toHaveBeenCalled()
  })
  it("reuses a complete local cache when server persistence fails", async () => {
    vi.mocked(extractProjectAccent).mockResolvedValue(theme("#d2ae76"))
    const save = vi.fn().mockRejectedValue(new Error("Offline"))
    const first = renderHook(() => useProjectAccent(video, scenes, true, save))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    first.unmount()
    renderHook(() => useProjectAccent(video, scenes, true, save))
    expect(extractProjectAccent).toHaveBeenCalledTimes(1)
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#d2ae76")
  })
  it("never persists partial samples or starts before the matching project has loaded", async () => {
    const save = vi.fn()
    vi.mocked(extractProjectAccent).mockResolvedValue({ ...theme("#80d897"), sample_count: 4 })
    const hook = renderHook(({ ready }) => useProjectAccent(video, scenes, ready, save), { initialProps: { ready: false } })
    expect(extractProjectAccent).not.toHaveBeenCalled()
    hook.rerender({ ready: true })
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#80d897"))
    expect(save).not.toHaveBeenCalled()
    expect(localStorage.getItem("video-context-accent:a")).toBeNull()
  })
  it("recomputes obsolete cached colors after switching to extracted frames in another project", async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    vi.mocked(extractProjectAccent).mockResolvedValue(theme("#80d897"))
    const hook = renderHook(({ project, ready }: { project: Video; ready: boolean }) => useProjectAccent(project, scenes, ready, save), {
      initialProps: { project: { ...video, accent_theme: theme("#e1b36d") }, ready: true },
    })
    hook.rerender({ project: { ...video, video_id: "b", accent_theme: { ...theme("#e1b36d"), source_key: "ct20-v1:frames:old" } }, ready: false })
    expect(extractProjectAccent).not.toHaveBeenCalled()
    hook.rerender({ project: { ...video, video_id: "b", accent_theme: { ...theme("#e1b36d"), source_key: "ct20-v1:frames:old" } }, ready: true })
    await waitFor(() => expect(save).toHaveBeenCalledWith("b", theme("#80d897"), expect.any(AbortSignal)))
    expect(document.documentElement.style.getPropertyValue("--primary")).toBe("#80d897")
  })
  it("allows an explicit resample even when a complete server cache exists", async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    vi.mocked(extractProjectAccent).mockResolvedValue(theme("#80d897"))
    const hook = renderHook(() => useProjectAccent({ ...video, accent_theme: theme("#e1b36d") }, scenes, true, save))
    act(() => hook.result.current.recompute())
    await waitFor(() => expect(hook.result.current.color).toBe("#80d897"))
    expect(extractProjectAccent).toHaveBeenCalledTimes(1)
    expect(hook.result.current.samples).toBe(20)
  })
})
