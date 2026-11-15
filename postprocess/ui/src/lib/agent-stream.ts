import type { AgentEvent, AgentResult } from "@/hooks/use-agent-search"

/** Fetch chunks may split JSON lines and even multibyte UTF-8 characters. */
export async function readAgentResponse(response: Response, onActivity: (event: AgentEvent) => void): Promise<AgentResult> {
  if (!response.ok || !response.headers?.get("Content-Type")?.includes("application/x-ndjson") || !response.body) {
    const value = await response.json()
    if (!response.ok) throw new Error(value?.error || "Could not search this video. Please try again.")
    return value
  }
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = "", result: AgentResult | undefined
  const consume = (line: string) => {
    if (!line.trim()) return
    const message = JSON.parse(line)
    if (message.type === "error") throw new Error(message.data?.error || "Search failed.")
    if (message.type === "result") result = message.data
    if (message.type === "activity" && message.data && ["preparing", "waiting", "tool", "tool_result", "validating"].includes(message.data.phase)
      && typeof message.data.label === "string" && typeof message.data.seconds === "number") onActivity(message.data)
  }
  try {
    while (!result) {
      const chunk = await reader.read()
      buffer += decoder.decode(chunk.value, { stream: !chunk.done })
      if (buffer.length > 2_000_000) throw new Error("Search response is too large.")
      let end = buffer.indexOf("\n")
      while (end >= 0) { consume(buffer.slice(0, end)); buffer = buffer.slice(end + 1); end = buffer.indexOf("\n") }
      if (chunk.done) { consume(buffer); break }
    }
    if (!result) throw new Error("The search connection ended before an answer arrived. Please try again.")
    return result
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
