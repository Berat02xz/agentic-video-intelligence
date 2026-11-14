import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { useCharacterWeb } from "./use-character-web"
import { characterWebData, layoutCharacterWeb, type CharacterWebReply, type CharacterWebRequest } from "@/lib/character-web"
import type { Scene } from "@/lib/video"

function snapshot(): Scene[] {
  return Array.from({ length: 160 }, (_, index) => ({ status: "prepared", source: { scene_id: `scene_${index}`, scene_start_time: index * 10,
    scene_end_time: index * 10 + 8, frame_timestamp: index * 10, frame_path: `frames/${index}.jpg`, dialogue_context: [],
    faces: [{ face_id: "a", character_id: `character_${index % 8}`, bbox: [0, 0, 10, 10] }] } }))
}
let workers: FakeWorker[]
class FakeWorker {
  messages: CharacterWebRequest[] = []
  onmessage: ((event: MessageEvent<CharacterWebReply>) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  terminate = vi.fn()
  constructor() { workers.push(this) }
  postMessage(message: CharacterWebRequest) { this.messages.push(message) }
  reply(data: CharacterWebReply) { this.onmessage?.({ data } as MessageEvent<CharacterWebReply>) }
}
beforeEach(() => { workers = []; vi.stubGlobal("Worker", FakeWorker); vi.stubGlobal("scheduler", { yield: vi.fn().mockResolvedValue(undefined) }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it("keeps packing off-thread, ignores a stale width, and reuses a completed layout on reopen", async () => {
  const scenes = snapshot(), data = characterWebData(scenes)
  const hook = renderHook(({ width }) => useCharacterWeb(scenes, width), { initialProps: { width: 300 } })
  const worker = workers[0]
  expect(hook.result.current.pending).toBe(true)
  await waitFor(() => expect(worker.messages.some(message => message.type === "ready")).toBe(true))
  hook.rerender({ width: 800 })
  act(() => { worker.reply({ type: "data", data }); worker.reply({ type: "layout", layout: layoutCharacterWeb(data.model, 300) }) })
  expect(hook.result.current.pending).toBe(true)
  const layout = layoutCharacterWeb(data.model, 800)
  act(() => worker.reply({ type: "layout", layout }))
  expect(hook.result.current.layout).toBe(layout)
  hook.unmount()
  expect(worker.terminate).toHaveBeenCalled()
  const reopened = renderHook(() => useCharacterWeb(scenes, 800))
  expect(reopened.result.current.layout).toBe(layout)
  expect(reopened.result.current.pending).toBe(false)
  expect(workers).toHaveLength(1)
})

it("cancels the old project and recovers from a failed worker with a sliced fallback", async () => {
  const first = snapshot(), next = snapshot()
  const hook = renderHook(({ scenes }) => useCharacterWeb(scenes, 300), { initialProps: { scenes: first } })
  const old = workers[0]
  hook.rerender({ scenes: next })
  act(() => old.reply({ type: "data", data: characterWebData(first) }))
  expect(hook.result.current.data).toBeUndefined()
  expect(old.terminate).toHaveBeenCalled()
  act(() => workers[1].onerror?.({ preventDefault: vi.fn() } as unknown as ErrorEvent))
  await waitFor(() => expect(hook.result.current.pending).toBe(false))
  expect(hook.result.current.layout?.nodes).toHaveLength(8)
})
