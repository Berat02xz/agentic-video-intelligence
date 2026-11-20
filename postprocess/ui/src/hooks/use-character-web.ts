import { useEffect, useRef, useState } from "react"
import { characterWebData, layoutCharacterWeb, packCharacterWeb, type CharacterWebData, type CharacterWebLayout, type CharacterWebReply, type CharacterWebRequest } from "@/lib/character-web"
import { feedSearchIndex } from "@/lib/scene-search"
import { yieldToBrowser } from "@/lib/yield-to-browser"
import type { Scene } from "@/lib/video"

interface Cached { data?: CharacterWebData; layouts: Map<number, CharacterWebLayout> }
// Snapshot identity invalidates the cache; old projects can be garbage collected.
const cache = new WeakMap<Scene[], Cached>()
function cached(scenes: Scene[]) {
  let entry = cache.get(scenes)
  if (!entry) { entry = { data: scenes.length < 128 ? characterWebData(scenes) : undefined, layouts: new Map() }; cache.set(scenes, entry) }
  return entry
}

export function useCharacterWeb(scenes: Scene[], width: number) {
  const entry = cached(scenes)
  const [reply, setReply] = useState<{ scenes: Scene[]; data?: CharacterWebData; layout?: CharacterWebLayout }>(() => ({ scenes, data: entry.data, layout: entry.layouts.get(width) }))
  const client = useRef<((width: number) => void) | null>(null)
  useEffect(() => {
    let active = true, failed = false, worker: Worker | undefined, requestedWidth = width, revision = 0
    const receive = (message: CharacterWebReply) => {
      if (!active) return
      if (message.type === "data") entry.data = message.data
      else {
        entry.layouts.set(message.layout.width, message.layout)
        if (entry.layouts.size > 4) entry.layouts.delete(entry.layouts.keys().next().value!)
        if (message.layout.width !== requestedWidth) return
      }
      setReply({ scenes, data: entry.data, layout: entry.layouts.get(requestedWidth) })
    }
    const local = async (target: number) => {
      const current = ++revision
      if (!target) return
      if (entry.layouts.has(target)) { receive({ type: "layout", layout: entry.layouts.get(target)! }); return }
      await yieldToBrowser()
      if (!active || current !== revision) return
      if (!entry.data) receive({ type: "data", data: characterWebData(scenes) })
      const packing = packCharacterWeb(entry.data!.model, target)
      let next = packing.next(), deadline = performance.now() + 8
      while (!next.done) {
        if (performance.now() >= deadline) {
          await yieldToBrowser()
          if (!active || current !== revision) return
          deadline = performance.now() + 8
        }
        next = packing.next()
      }
      receive({ type: "layout", layout: next.value })
    }
    const fallback = () => {
      if (failed || !active) return
      failed = true; worker?.terminate(); client.current = target => { requestedWidth = target; void local(target) }
      void local(requestedWidth)
    }
    // Small casts finish in a few milliseconds; large casts are built and packed off-thread.
    if (entry.data) fallback()
    else try {
      worker = new Worker(new URL("../workers/character-web.worker.ts", import.meta.url), { type: "module" })
      worker.onmessage = (event: MessageEvent<CharacterWebReply>) => receive(event.data)
      worker.onerror = event => { event.preventDefault(); fallback() }
      const send = (message: CharacterWebRequest) => worker!.postMessage(message)
      client.current = target => { requestedWidth = target; if (entry.layouts.has(target)) receive({ type: "layout", layout: entry.layouts.get(target)! }); else send({ type: "layout", width: target }) }
      void feedSearchIndex(scenes, batch => send({ type: "append", scenes: batch }), () => active && !failed)
        .then(complete => { if (complete) send({ type: "ready" }) }).catch(fallback)
    } catch { fallback() }
    client.current?.(width)
    return () => { active = false; revision++; client.current = null; worker?.terminate() }
  }, [scenes])
  useEffect(() => { client.current?.(width) }, [scenes, width])
  const data = reply.scenes === scenes ? reply.data : entry.data
  const layout = entry.layouts.get(width) || (reply.scenes === scenes && reply.layout?.width === width ? reply.layout : undefined)
  // Keep tiny casts synchronous for first paint; no worker spin-up or loading flash.
  if (!layout && data && scenes.length < 128 && data.model.characters.length <= 24 && width) {
    const initial = layoutCharacterWeb(data.model, width)
    entry.layouts.set(width, initial)
    return { data, layout: initial, pending: false }
  }
  return { data, layout, pending: !layout }
}
