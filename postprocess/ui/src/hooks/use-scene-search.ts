import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"
import { feedSearchIndex, SceneSearchIndex, type SearchMessage, type SearchRequest, type SearchResult } from "@/lib/scene-search"
import type { Scene } from "@/lib/video"

/** The input is urgent. Indexing/filtering live in a worker; only the latest reply commits. */
export function useSceneSearch(scenes: Scene[], query: string, characters: string[], scope: string) {
  const characterKey = JSON.stringify(characters)
  const criteria = useMemo(() => ({ query, characters, scope }), [query, characterKey, scope])
  const deferred = useDeferredValue(criteria)
  const key = JSON.stringify(criteria)
  const client = useRef<((request: SearchRequest) => void) | null>(null)
  const serial = useRef(0)
  const [reply, setReply] = useState<{ scenes: Scene[]; result: SearchResult } | null>(null)
  useEffect(() => {
    let active = true, failed = false, worker: Worker | undefined, latest: SearchRequest | undefined
    const receive = (result: SearchResult) => {
      if (!active || result.id !== serial.current) return
      startTransition(() => setReply(previous => {
        if (!active || result.id !== serial.current) return previous
        const old = previous?.scenes === scenes ? previous.result.indices : undefined
        const indices = old?.length === result.indices.length && old.every((value, index) => value === result.indices[index]) ? old : result.indices
        const oldCounts = previous?.scenes === scenes ? previous.result.counts : undefined
        const counts = oldCounts?.every((value, index) => value === result.counts[index]) ? oldCounts : result.counts
        return { scenes, result: { ...result, indices, counts } }
      }))
    }
    const fallback = () => {
      if (failed || !active) return
      failed = true; worker?.terminate()
      const index = new SceneSearchIndex()
      let ready = false
      const run = async (request: SearchRequest) => {
        const result = await index.search(request, () => active && latest?.id === request.id)
        if (result) receive(result)
      }
      client.current = request => { latest = request; if (ready) void run(request) }
      void feedSearchIndex(scenes, (batch, offset) => index.append(batch, offset), () => active).then(complete => {
        ready = complete
        if (ready && latest) void run(latest)
      })
    }
    try {
      if (!scenes.length) { fallback(); return () => { active = false; client.current = null } }
      worker = new Worker(new URL("../workers/scene-search.worker.ts", import.meta.url), { type: "module" })
      worker.onmessage = (event: MessageEvent<SearchResult>) => receive(event.data)
      worker.onerror = event => { event.preventDefault(); fallback() }
      const send = (message: SearchMessage) => worker!.postMessage(message)
      client.current = request => { latest = request; send({ type: "search", request }) }
      void feedSearchIndex(scenes, (batch, offset) => send({ type: "append", scenes: batch, offset }), () => active && !failed)
        .then(complete => { if (complete) send({ type: "ready" }) }).catch(fallback)
    } catch { fallback() }
    return () => { active = false; client.current = null; worker?.terminate() }
  }, [scenes])
  useEffect(() => {
    const request: SearchRequest = { ...deferred, id: ++serial.current, key: JSON.stringify(deferred) }
    client.current?.(request)
  }, [scenes, deferred])
  const result = reply?.scenes === scenes ? reply.result : undefined
  const filtered = useMemo(() => result ? result.indices.map(index => scenes[index]) : scenes, [scenes, result?.indices])
  const counts = useMemo<[string, string, number][]>(() => [["all", "All", result?.counts[0] ?? scenes.length], ["dialogue", "Dialogue", result?.counts[1] ?? 0],
    ["people", "People", result?.counts[2] ?? 0], ["unknown", "Unidentified", result?.counts[3] ?? 0]], [result?.counts, scenes.length])
  return { filtered, counts, appliedQuery: result?.query || "", appliedFilters: result?.filtered || false, pending: !result || result.key !== key }
}
