import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { faceRectangle, mediaUrl, type Face, type Scene } from "@/lib/video"
import { cn } from "@/lib/utils"

interface Props {
  videoId: string
  scene: Scene
  boxes: boolean
  labels?: boolean
  onFace?: (face: Face) => void
  className?: string
  presentation?: "fit" | "fill"
}

export function FaceFrame({ videoId, scene, boxes, labels = true, onFace, className, presentation = "fit" }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const [image, setImage] = useState({ width: 0, height: 0 })
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(1)
  const src = mediaUrl(videoId, scene.source.frame_path)

  useEffect(() => {
    setImage({ width: 0, height: 0 })
    setFailed(false)
    const node = imageRef.current
    if (node?.complete && node.naturalWidth) setImage({ width: node.naturalWidth, height: node.naturalHeight })
  }, [src])

  useEffect(() => {
    const node = container.current
    if (!node) return
    const measure = () => {
      setSize({ width: node.clientWidth, height: node.clientHeight })
      setZoom(presentation === "fill" ? Number.parseFloat(getComputedStyle(node).getPropertyValue("--media-fill-zoom")) || 1 : 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [presentation])

  return <div ref={container} data-presentation={presentation} className={cn("face-frame relative size-full overflow-hidden bg-black", className)}>
    {!failed && src ? <img ref={imageRef} src={src} alt={`Representative frame for ${scene.source.scene_id}`}
      className="face-frame-image" loading={labels ? "eager" : "lazy"} onError={() => setFailed(true)}
      onLoad={event => setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
      : <span className="absolute inset-0 grid place-items-center text-xs text-neutral-400">Frame unavailable</span>}
    {boxes && !failed && scene.source.faces.map(face => {
      const rect = faceRectangle(face.bbox, image.width, image.height, size.width, size.height, presentation === "fill" ? "cover" : "contain", zoom)
      if (!rect) return null
      const label = face.character_id || `Unidentified · ${face.face_id}`
      const content = labels && <Badge className={cn("pointer-events-none absolute -left-px rounded-sm px-1 py-0.5 font-mono text-[9px]",
        rect.top < 24 ? "top-0" : "bottom-full", face.character_id ? "bg-emerald-950 text-emerald-100" : "bg-amber-950 text-amber-100")}>{label}</Badge>
      const style = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
      const className = cn("face-box absolute block min-h-0 min-w-0 rounded-sm border-2 bg-transparent p-0 hover:bg-white/10 focus-visible:ring-white",
        face.character_id ? "border-emerald-400" : "border-amber-400")
      return onFace ? <Button key={face.face_id} variant="ghost" className={className} style={style}
        aria-label={`Filter scenes for ${label}`} title={label} onClick={() => onFace(face)}>{content}</Button>
        : <span key={face.face_id} className={className} style={style}>{content}</span>
    })}
  </div>
}
