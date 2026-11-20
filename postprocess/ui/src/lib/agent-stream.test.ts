import { describe, expect, it, vi } from "vitest"
import { readAgentResponse } from "./agent-stream"

const encode = (value: unknown) => new TextEncoder().encode(`${JSON.stringify(value)}\n`)
function streamResponse(chunks: Uint8Array[]) {
  return new Response(new ReadableStream({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close() } }), { headers: { "Content-Type": "application/x-ndjson" } })
}

describe("agent progress stream", () => {
  it("decodes split UTF-8 lines, progress and final results", async () => {
    const activity = { phase: "tool", label: "Searching café scenes", seconds: 1, tool: "search_video_segments" }
    const result = { kind: "scenes", text: "Found café scenes", scene_ids: ["scene_0001"] }
    const bytes = new TextEncoder().encode(`${JSON.stringify({ type: "activity", data: activity })}\n${JSON.stringify({ type: "result", data: result })}`)
    const onEvent = vi.fn()
    expect(await readAgentResponse(streamResponse(Array.from(bytes, byte => new Uint8Array([byte]))), onEvent)).toEqual(result)
    expect(onEvent).toHaveBeenCalledWith(activity)
  })
  it("keeps stream errors and interrupted connections actionable", async () => {
    await expect(readAgentResponse(streamResponse([encode({ type: "error", data: { error: "Budget reached" } })]), vi.fn())).rejects.toThrow("Budget reached")
    await expect(readAgentResponse(streamResponse([]), vi.fn())).rejects.toThrow("ended before an answer")
  })
  it("still accepts ordinary JSON from older servers", async () => {
    const result = { kind: "answer", text: "Done", scene_ids: [] }
    expect(await readAgentResponse(new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } }), vi.fn())).toEqual(result)
  })
})
