import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { PreviewImage } from "@/components/preview-image"

const waveformHeights = [3, 6, 12, 19, 11, 15, 8, 12, 5, 3]

export function TranscriptionWave({ paused }: { paused: boolean }) {
  return <span className="transcription-wave" aria-hidden="true" data-paused={paused}>
    {waveformHeights.map((height, index) => <span key={index}
      style={{ height, animationDelay: `${index * -95}ms` }} />)}
  </span>
}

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

export function SceneCutLine({ count, paused, preview }: { count: number; paused: boolean; preview: boolean }) {
  const previous = useRef(count)
  const [cuts, setCuts] = useState<number[]>(preview ? [count] : [])
  useEffect(() => {
    if (count > previous.current && !paused) {
      // Polls can contain several cuts: mark the arrival, without inventing cut timestamps.
      setCuts(value => [...value, count].slice(-24))
    }
    previous.current = count
  }, [count, paused])
  return <svg className="scene-cut-line" viewBox="0 0 160 28" preserveAspectRatio="none" aria-hidden="true" data-paused={paused}>
    <path className="scene-cut-track" d="M0 14 H156" />
    {cuts.map(cut => <g key={cut} className="scene-cut-mark" onAnimationEnd={() => setCuts(value => value.filter(item => item !== cut))}>
      <path className="scene-cut-gap" d="M148 14 H156" />
      <path className="scene-cut-edge" d="M147 11 V17 M157 11 V17" />
    </g>)}
    <circle className="scene-cut-head" cx="158" cy="14" r="2" />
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
    {frames.map(frame => <span className="frame-arrival" key={frame} role="listitem">
      {preview ? <span className="processing-placeholder" role="img" aria-label={`Frame ${frame} preview`} /> : <PreviewImage videoId={videoId} path={`frames/scene_${String(frame).padStart(4, "0")}.jpg`} kind="scene" alt={`Extracted frame ${frame}`} width={64} height={28} sizes="64px" onError={event => { event.currentTarget.hidden = true }} />}
    </span>)}
  </div>
}
