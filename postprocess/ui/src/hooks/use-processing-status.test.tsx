import { act, cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useProcessingStatus } from "./use-processing-status"
import type { ProcessingStatus, Video } from "@/lib/video"

const status: ProcessingStatus = { status: "running", phase: "faces", label: "Matching characters", progress: .5, done: 5, total: 10 }
const video: Video = { video_id: "a", title: "A", source_path: "source.mp4", has_characters: false, processing: status }
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal("fetch", vi.fn()) })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const response = (processing: ProcessingStatus) => ({ ok: true, json: async () => ({ processing, video: { ...video, has_analysis: processing.status === "completed" } }) })

describe("processing status polling", () => {
  it("follows progress and stops polling once results are ready", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response(status) as Response).mockResolvedValueOnce(response({ ...status, status: "completed", phase: "ready", label: "Ready", progress: 1 }) as Response)
    const update = vi.fn()
    renderHook(() => useProcessingStatus(video, update))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(update).toHaveBeenCalledWith("a", expect.objectContaining({ done: 5 }), expect.anything())
    await act(async () => { await vi.advanceTimersByTimeAsync(900) })
    expect(update).toHaveBeenLastCalledWith("a", expect.objectContaining({ status: "completed" }), expect.objectContaining({ has_analysis: true }))
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it("preserves the latest measured stage when reconnecting and cancels old project requests", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({ ...status, phase: "transcription", done: 20, total: 100, progress: .2 }) as Response)
      .mockRejectedValue(new Error("Offline"))
    const update = vi.fn()
    const view = renderHook(({ project }) => useProcessingStatus(project, update), { initialProps: { project: video } })
    await act(async () => { await vi.advanceTimersByTimeAsync(6000) })
    expect(update).toHaveBeenLastCalledWith("a", expect.objectContaining({ connection_lost: true, phase: "transcription", done: 20 }))
    const signal = vi.mocked(fetch).mock.calls[0][1]!.signal!
    view.rerender({ project: { ...video, video_id: "b", processing: null } })
    expect(signal.aborted).toBe(true)
    const calls = vi.mocked(fetch).mock.calls.length
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(fetch).toHaveBeenCalledTimes(calls)
  })
})
