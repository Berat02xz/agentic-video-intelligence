import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useSceneSearch } from "./use-scene-search"
import type { SearchMessage, SearchRequest, SearchResult } from "@/lib/scene-search"
import type { Scene } from "@/lib/video"

const scenes: Scene[] = [0, 1, 2].map(index => ({ status: "prepared", source: {
  scene_id: `scene_${index}`, scene_start_time: index, scene_end_time: index + 1, frame_timestamp: index + .5,
  frame_path: `${index}.jpg`, faces: [], dialogue_context: [{ segment_id: `${index}`, start_time: index, end_time: index + 1, text: ["desert", "city", "desert city"][index] }],
} }))
let workers: FakeWorker[]
class FakeWorker {
  messages: SearchMessage[] = []
  onmessage: ((event: MessageEvent<SearchResult>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminate = vi.fn()
  constructor() { workers.push(this) }
  postMessage(message: SearchMessage) { this.messages.push(message) }
  request() { return (this.messages.filter(message => message.type === "search").at(-1) as { request: SearchRequest }).request }
  reply(request: SearchRequest, indices: number[]) {
    this.onmessage?.({ data: { id: request.id, key: request.key, query: request.query, filtered: Boolean(request.query), indices, counts: [indices.length, 0, 0, 0] } } as MessageEvent<SearchResult>)
  }
}
beforeEach(() => {
  workers = []
  vi.stubGlobal("Worker", FakeWorker)
  vi.stubGlobal("scheduler", { yield: vi.fn().mockResolvedValue(undefined) })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("background scene search", () => {
  it("keeps existing results while typing, only applies the newest reply, and indexes a snapshot once", async () => {
    const hook = renderHook(({ query }) => useSceneSearch(scenes, query, [], "all"), { initialProps: { query: "" } })
    const worker = workers[0]
    await waitFor(() => expect(worker.messages.some(message => message.type === "ready")).toBe(true))
    act(() => worker.reply(worker.request(), [0, 1, 2]))
    hook.rerender({ query: "desert" })
    const old = worker.request()
    hook.rerender({ query: "city" })
    const newest = worker.request()
    expect(hook.result.current.pending).toBe(true)
    expect(hook.result.current.filtered).toEqual(scenes)
    act(() => worker.reply(newest, [1, 2]))
    expect(hook.result.current.appliedQuery).toBe("city")
    act(() => worker.reply(old, [0]))
    expect(hook.result.current.filtered).toEqual([scenes[1], scenes[2]])
    expect(hook.result.current.pending).toBe(false)
    expect(worker.messages.filter(message => message.type === "append")).toHaveLength(1)
  })
  it("terminates the previous project's worker and ignores any late reply", async () => {
    const hook = renderHook(({ data }) => useSceneSearch(data, "city", [], "all"), { initialProps: { data: scenes } })
    const old = workers[0], oldRequest = old.request()
    const next = [{ ...scenes[1], source: { ...scenes[1].source, scene_id: "another_project" } }]
    hook.rerender({ data: next })
    expect(old.terminate).toHaveBeenCalledTimes(1)
    act(() => old.reply(oldRequest, [2]))
    expect(hook.result.current.filtered).toEqual(next)
    const current = workers[1]
    act(() => current.reply(current.request(), [0]))
    expect(hook.result.current.pending).toBe(false)
    hook.unmount()
    expect(current.terminate).toHaveBeenCalledTimes(1)
  })
  it("does not repeat a search when callers provide equivalent character-filter arrays", async () => {
    const hook = renderHook(() => useSceneSearch(scenes, "city", [], "all"))
    const worker = workers[0]
    act(() => worker.reply(worker.request(), [1, 2]))
    hook.rerender()
    await waitFor(() => expect(hook.result.current.pending).toBe(false))
    expect(worker.messages.filter(message => message.type === "search")).toHaveLength(1)
  })
  it("falls back to sliced processing when workers and the scheduler are unavailable", async () => {
    vi.stubGlobal("Worker", undefined); vi.stubGlobal("scheduler", undefined)
    const hook = renderHook(() => useSceneSearch(scenes, "city", [], "all"))
    await waitFor(() => expect(hook.result.current.pending).toBe(false))
    expect(hook.result.current.filtered).toEqual([scenes[1], scenes[2]])
  })
  it("recovers from an asynchronous worker failure without losing the latest query", async () => {
    const hook = renderHook(() => useSceneSearch(scenes, "city", [], "all"))
    act(() => workers[0].onerror?.({ preventDefault: vi.fn() } as unknown as ErrorEvent))
    await waitFor(() => expect(hook.result.current.pending).toBe(false))
    expect(hook.result.current.filtered).toEqual([scenes[1], scenes[2]])
    expect(workers[0].terminate).toHaveBeenCalledTimes(1)
  })
})
