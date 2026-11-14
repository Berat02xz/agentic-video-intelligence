import { useEffect, useRef, useState, type CSSProperties } from "react"
import { UserRound } from "lucide-react"
import { type FacePreview } from "@/lib/video"
import { PreviewImage } from "@/components/preview-image"

const MAX_VISIBLE = 16
const EMPTY: FacePreview[] = []

function FaceArrival({ face, index, capacity, paused, videoId, preview }: {
  face: FacePreview; index: number; capacity: number; paused: boolean; videoId: string; preview: boolean
}) {
  const [failed, setFailed] = useState(false)
  const visible = index < capacity
  const age = index / Math.max(1, capacity - 1)
  const label = face.character_id.replace("character_", "Character ")
  return <span className="face-arrival" role="listitem" aria-hidden={!visible} data-paused={paused}
    title={`${label} added to face bank`} style={{ "--face-x": `${index * 26}px`, "--face-scale": Math.max(.4, 1 - age * .45), "--face-opacity": visible ? 1 - age * .45 : 0 } as CSSProperties}>
    {preview ? <span className="processing-placeholder" role="img" aria-label={label} /> : failed ? <UserRound aria-label={label} /> : <PreviewImage videoId={videoId} path={face.reference_path} alt={label} width={32} height={32}
      decoding="async" draggable={false} onError={() => setFailed(true)} />}
  </span>
}

/** A bounded arrival queue decouples individual portraits from batched status polls. */
export function LiveFaceStream({ faces = EMPTY, videoId, paused, preview = false }: { faces?: FacePreview[]; videoId: string; paused: boolean; preview?: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const seen = useRef(new Set<string>(preview ? faces.map(face => face.character_id) : []))
  const [queue, setQueue] = useState<FacePreview[]>([])
  const [visible, setVisible] = useState<FacePreview[]>(preview ? faces.slice(-6).reverse() : [])
  const [capacity, setCapacity] = useState(6)
  useEffect(() => {
    const fresh = faces.filter(face => {
      if (seen.current.has(face.character_id)) return false
      seen.current.add(face.character_id)
      return true
    })
    if (fresh.length) setQueue(previous => [...previous, ...fresh].slice(-24))
  }, [faces])
  useEffect(() => {
    if (paused || !queue.length) return
    const timer = setTimeout(() => {
      setVisible(previous => [queue[0], ...previous].slice(0, MAX_VISIBLE))
      setQueue(previous => previous.slice(1))
    }, visible.length ? 380 : 0)
    return () => clearTimeout(timer)
  }, [queue, paused, visible.length])
  useEffect(() => {
    const node = host.current
    if (!node) return
    const measure = () => setCapacity(Math.max(1, Math.min(MAX_VISIBLE, Math.floor(((node.clientWidth || 160) - 32) / 26) + 1)))
    const observer = new ResizeObserver(measure)
    observer.observe(node); measure()
    return () => observer.disconnect()
  }, [])
  return <div className="live-face-stream" ref={host} role="list" aria-label="Live face bank, newest first" data-paused={paused}>
    {visible.map((face, index) => <FaceArrival key={face.character_id} face={face} index={index} capacity={capacity} paused={paused} videoId={videoId} preview={preview} />)}
  </div>
}
