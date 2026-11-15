import { useCallback, useEffect, useRef, useState } from "react"
import { readAgentResponse } from "@/lib/agent-stream"

export interface AgentResult {
  kind: "scenes" | "answer"; text: string; scene_ids: string[]
  diagnostics?: { model: string; reasoning: string; transport: string; seconds: number; request_id?: string
    usage: { input_tokens: number; output_tokens: number; requests: number }
    tools: { tool: string; arguments: unknown; characters: number; error: boolean }[] }
}
export interface AgentEvent {
  phase: "preparing" | "waiting" | "tool" | "tool_result" | "validating"; label: string; seconds: number
  tool?: string; call_id?: string; arguments?: unknown; round?: number; scene_count?: number | null; characters?: number; error?: boolean
}
export interface AgentState { phase: "idle" | "thinking" | "scenes" | "answer" | "error"; result?: AgentResult; error?: string; preview?: boolean; activity?: AgentEvent; events?: AgentEvent[] }
const IDLE: AgentState = { phase: "idle" }

/** Editing, clearing and switching projects invalidate stale responses immediately. */
export function useAgentSearch(videoId: string) {
  const [state, setState] = useState<AgentState>(IDLE)
  const [historyRevision, setHistoryRevision] = useState(0)
  const request = useRef<AbortController | null>(null)
  const generation = useRef(0)
  const clear = useCallback(() => {
    generation.current++; request.current?.abort(); request.current = null; setState(IDLE)
  }, [])
  useEffect(() => { clear(); return () => { generation.current++; request.current?.abort(); request.current = null } }, [videoId, clear])
  const send = useCallback(async (question: string, currentSceneId: string | null, playbackTime: number) => {
    if (request.current || !question.trim()) return
    const controller = new AbortController(), id = ++generation.current
    request.current = controller; setState({ phase: "thinking", events: [], activity: { phase: "preparing", label: "Starting search", seconds: 0 } })
    const timer = setTimeout(() => controller.abort("timeout"), 150000)
    try {
      const response = await fetch(`/api/videos/${encodeURIComponent(videoId)}/search`, { method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", "Accept": "application/x-ndjson" }, body: JSON.stringify({ question: question.trim(), current_scene_id: currentSceneId, playback_time: playbackTime }) })
      const value = await readAgentResponse(response, event => {
        if (id === generation.current) setState(previous => ({ ...previous, activity: event, events: [...(previous.events || []), event].slice(-80) }))
      })
      if (!["scenes", "answer"].includes(value.kind) || typeof value.text !== "string" || !Array.isArray(value.scene_ids) || value.scene_ids.some((s: unknown) => typeof s !== "string")) throw new Error("The server returned an invalid answer.")
      if (id === generation.current) setState(previous => ({ phase: value.kind, result: value, events: previous.events }))
    } catch (error) {
      if (id === generation.current) setState(previous => ({ phase: "error", events: previous.events, error: controller.signal.aborted ? "Search timed out. Try a narrower question." : error instanceof Error ? error.message : "Search failed." }))
    } finally {
      clearTimeout(timer)
      setHistoryRevision(value => value + 1)
      if (id === generation.current) request.current = null
    }
  }, [videoId])
  return { state, send, clear, historyRevision }
}
