import { characterWebData, layoutCharacterWeb, type CharacterWebData, type CharacterWebRequest, type CharacterWebReply } from "../lib/character-web"
import type { Scene } from "../lib/video"

const scenes: Scene[] = []
let data: CharacterWebData | undefined, width = 0
const send = (reply: CharacterWebReply) => postMessage(reply)
self.onmessage = ({ data: message }: MessageEvent<CharacterWebRequest>) => {
  if (message.type === "append") scenes.push(...message.scenes)
  if (message.type === "ready") {
    data = characterWebData(scenes)
    scenes.length = 0
    send({ type: "data", data })
  }
  if (message.type === "layout") width = message.width
  if (data && width) send({ type: "layout", layout: layoutCharacterWeb(data.model, width) })
}
