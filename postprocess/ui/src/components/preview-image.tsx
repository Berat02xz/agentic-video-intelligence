import { useState, type ImgHTMLAttributes } from "react"
import { mediaUrl, previewUrl } from "@/lib/video"

/** Native density selection, async decode, and an original-image fallback for older servers. */
export function PreviewImage({ videoId, path, kind = "avatar", ...props }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet"> & {
  videoId: string; path?: string | null; kind?: "scene" | "avatar"
}) {
  const [failed, setFailed] = useState("")
  const preview = previewUrl(videoId, path, kind === "scene" ? "scene-128" : "avatar-112")
  const usePreview = preview && failed !== preview
  const large = kind === "scene" && previewUrl(videoId, path, "scene-256")
  return <img {...props} src={usePreview ? preview : mediaUrl(videoId, path)}
    srcSet={usePreview && large ? `${preview} 128w, ${large} 256w` : undefined}
    sizes={usePreview && large ? props.sizes || "(max-width: 600px) 110px, 128px" : undefined} decoding="async"
    onError={event => { if (usePreview) setFailed(preview); else props.onError?.(event) }} />
}
