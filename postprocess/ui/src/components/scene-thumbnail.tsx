import { Film } from "lucide-react"
import { memo } from "react"
import { mediaUrl, type Scene } from "@/lib/video"

/** The same saved image, crop, and loading behavior in both scene browsers. */
export const SceneThumbnail = memo(function SceneThumbnail({ scene, videoId, eager = false, labelled = false }: {
  scene: Scene; videoId: string; eager?: boolean; labelled?: boolean
}) {
  return scene.source.frame_path ? <img className="scene-frame-image" src={mediaUrl(videoId, scene.source.frame_path)}
    alt={labelled ? `Representative frame for ${scene.source.scene_id}` : ""} loading={eager ? "eager" : "lazy"} decoding="async" draggable={false} />
    : <span className="filmstrip-preview"><Film />Original video</span>
})
