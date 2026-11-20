import { Film } from "lucide-react"
import { memo } from "react"
import { type Scene } from "@/lib/video"
import { PreviewImage } from "@/components/preview-image"

/** The same saved image, crop, and loading behavior in both scene browsers. */
export const SceneThumbnail = memo(function SceneThumbnail({ scene, videoId, eager = false, labelled = false, inactive = false }: {
  scene: Scene; videoId: string; eager?: boolean; labelled?: boolean; inactive?: boolean
}) {
  return scene.source.frame_path ? <PreviewImage className="scene-frame-image" videoId={videoId} path={scene.source.frame_path} kind="scene"
    width={128} height={46} alt={labelled ? `Representative frame for ${scene.source.scene_id}` : ""} loading={eager && !inactive ? "eager" : "lazy"} fetchPriority={inactive ? "low" : undefined} draggable={false} />
    : <span className="filmstrip-preview"><Film />Original video</span>
})
