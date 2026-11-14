import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { PreviewImage } from "@/components/preview-image"

/** Only admin previews synthesize events. Live visuals use the existing status poll. */
export function useStatusPreviewTick(active: boolean) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setTick(value => value + 1), 1100)
    return () => clearInterval(timer)
  }, [active])
  return tick
}

export function SceneBeat({ count, paused, preview }: { count: number; paused: boolean; preview: boolean }) {
  const previous = useRef(count)
  const lastHit = useRef(-Infinity)
  const [hit, setHit] = useState(preview ? 1 : 0)
  useEffect(() => {
    if (count > previous.current && !paused && performance.now() - lastHit.current >= 650) {
      lastHit.current = performance.now()
      setHit(value => value + 1)
    }
    previous.current = count
  }, [count, paused])
  return <svg className="scene-beat" viewBox="0 0 160 32" preserveAspectRatio="none" aria-hidden="true" data-paused={paused}>
    <path className="scene-beat-baseline" d="M0 16 H160" />
    {hit > 0 && <path key={hit} className="scene-beat-hit" d="M0 16 H52 L61 12 L68 22 L77 3 L86 28 L95 12 L104 16 H160" />}
  </svg>
}

export function UploadBytes({ paused }: { paused: boolean }) {
  return <span className="upload-bytes" aria-hidden="true" data-paused={paused}>
    {Array.from({ length: 6 }, (_, index) => <span key={index} style={{ "--byte-index": index } as CSSProperties} />)}
  </span>
}

export function LiveFrameStream({ done, videoId, preview, paused }: { done: number; videoId: string; preview: boolean; paused: boolean }) {
  const [shown, setShown] = useState(done)
  useEffect(() => { if (!paused) setShown(done) }, [done, paused])
  const frames = useMemo(() => Array.from({ length: Math.min(8, shown) }, (_, index) => shown - index), [shown])
  return <div className="live-frame-stream" role="list" aria-label="Recently extracted frames" data-paused={paused}>
    {frames.map((frame, index) => <span className="frame-arrival" key={frame} role="listitem" style={{ "--frame-x": `${index * -28}px`, zIndex: 8 - index } as CSSProperties}>
      {preview ? <span className="processing-placeholder" role="img" aria-label={`Frame ${frame} preview`} /> : <PreviewImage videoId={videoId} path={`frames/scene_${String(frame).padStart(4, "0")}.jpg`} kind="scene" alt={`Extracted frame ${frame}`} width={64} height={28} sizes="64px" onError={event => { event.currentTarget.hidden = true }} />}
    </span>)}
  </div>
}
