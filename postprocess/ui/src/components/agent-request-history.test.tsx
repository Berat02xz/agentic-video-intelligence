import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { AgentRequestHistory } from "./agent-request-history"

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it("shows per-project measurements and expands model/tool timing", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ total: 1, next_offset: null, requests: [{
    request_id: "one", created_at: "2026-11-15T10:00:00Z", question: "Find this room", status: "completed",
    seconds: 2.5, tool_calls: 1, scenes_read: 8, scenes_returned: 3, estimated_cost_usd: .000123,
    known_cost_usd: .000123, unpriced_calls: 0,
    model_calls: [{ round: 1, model: "gpt-6-luna", seconds: 2, input_tokens: 1000, output_tokens: 46, estimated_cost_usd: .000123, status: "completed" }],
    tools: [{ tool: "search_video_segments", round: 1, seconds: .01, scenes_read: 8, status: "completed" }],
  }] }) })))
  render(<AgentRequestHistory videoId="project-one" />)
  expect(await screen.findByText("2.50s")).toBeTruthy()
  expect(screen.getByText("$0.000123", { selector: "td" })).toBeTruthy()
  expect(screen.getByText("8", { selector: "td" })).toBeTruthy()
  expect(screen.getByText("3", { selector: "td" })).toBeTruthy()
  fireEvent.click(screen.getByText("Find this room"))
  expect(screen.getByText(/Round 1: 2.00s/)).toBeTruthy()
  expect(screen.getByText(/search_video_segments: 0.010s/)).toBeTruthy()
  expect(fetch).toHaveBeenCalledWith("/api/videos/project-one/search-history", expect.anything())
})

it("aborts previous project history before switching", async () => {
  const signals: AbortSignal[] = []
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    signals.push(options.signal)
    return { ok: true, json: async () => ({ total: 0, next_offset: null, requests: [] }) }
  }))
  const view = render(<AgentRequestHistory videoId="old" />)
  await screen.findByText("No agent requests recorded yet.")
  view.rerender(<AgentRequestHistory videoId="new" />)
  await screen.findByText("No agent requests recorded yet.")
  expect(signals[0].aborted).toBe(true)
  expect(fetch).toHaveBeenLastCalledWith("/api/videos/new/search-history", expect.anything())
})

it("revalidates after a request completes while the panel stays open", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ requests: [], total: 0, next_offset: null }) })))
  const view = render(<AgentRequestHistory videoId="one" refreshKey="0" />)
  await screen.findByText("No agent requests recorded yet.")
  vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ requests: [], total: 1, next_offset: null }) } as Response)
  view.rerender(<AgentRequestHistory videoId="one" refreshKey="1" />)
  expect(await screen.findByText("1 request · Top 10 matches · USD estimates")).toBeTruthy()
  fireEvent(window, new Event("focus"))
  await screen.findByText("No agent requests recorded yet.")
  expect(fetch).toHaveBeenCalledTimes(3)
})

it("reports incompatible server responses instead of silently claiming empty history", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ frames: [] }) })))
  render(<AgentRequestHistory videoId="one" />)
  expect(await screen.findByText(/Restart the Python viewer/)).toBeTruthy()
  expect(screen.queryByText("No agent requests recorded yet.")).toBeNull()
})

it("keeps older records without model/tool breakdowns readable", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ total: 1, requests: [{ request_id: "old", question: "Older request", created_at: "2026-11-15T10:00:00Z", status: "completed" }] }) })))
  render(<AgentRequestHistory videoId="one" />)
  expect(await screen.findByText("Older request")).toBeTruthy()
  fireEvent.click(screen.getByText("Older request"))
  expect(screen.getByText(/0 model calls/)).toBeTruthy()
})
