import { SceneSearchIndex, type SearchMessage, type SearchRequest, type SearchResult } from "../lib/scene-search"

const scope = globalThis as unknown as { onmessage: (event: MessageEvent<SearchMessage>) => void; postMessage: (result: SearchResult) => void }
const index = new SceneSearchIndex()
let ready = false, latest: SearchRequest | undefined
async function search(request: SearchRequest) {
  const result = await index.search(request, () => latest?.id === request.id)
  if (result) scope.postMessage(result)
}
scope.onmessage = ({ data }) => {
  if (data.type === "append") index.append(data.scenes, data.offset)
  else if (data.type === "ready") { ready = true; if (latest) void search(latest) }
  else { latest = data.request; if (ready) void search(latest) }
}
