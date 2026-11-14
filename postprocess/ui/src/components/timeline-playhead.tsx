import { useLayoutEffect, useRef, type RefObject } from "react"
import type { Scene } from "@/lib/video"

interface Props { player: RefObject<HTMLVideoElement | null>; scene: Scene; time: number }

/** Move just the marker on each display frame, without rendering the workspace. */
export function TimelinePlayhead({ player, scene, time }: Props) {
  const marker = useRef<HTMLSpanElement>(null)
  const fallbackTime = useRef(time)
  const draw = useRef<(() => void) | null>(null)
  const start = scene.source.scene_start_time, end = scene.source.scene_end_time

  useLayoutEffect(() => { fallbackTime.current = time; draw.current?.() }, [time])
  useLayoutEffect(() => {
    const line = marker.current, video = player.current, thumbnail = line?.parentElement
    if (!line || !thumbnail) return
    let width = thumbnail.clientWidth, frame: number | null = null, disposed = false
    const paint = () => {
      const clock = video && video.readyState >= 1 ? video.currentTime : fallbackTime.current
      const progress = Math.max(0, Math.min(1, (clock - start) / (end - start)))
      line.style.transform = `translate3d(${progress * width}px, 0, 0)`
    }
    const animate = () => {
      frame = null
      if (disposed) return
      paint()
      if (video && !video.paused && !video.ended && !video.seeking) frame = requestAnimationFrame(animate)
      else line.dataset.playing = "false"
    }
    const resume = () => {
      paint()
      if (video && !video.paused && !video.ended && !video.seeking && frame === null) {
        line.dataset.playing = "true"
        frame = requestAnimationFrame(animate)
      }
    }
    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame)
      frame = null; line.dataset.playing = "false"; paint()
    }
    const observer = new ResizeObserver(() => { width = thumbnail.clientWidth; paint() })
    observer.observe(thumbnail)
    draw.current = paint
    const resumeEvents = ["play", "playing", "seeked", "loadedmetadata"] as const
    const stopEvents = ["pause", "ended", "waiting", "seeking", "emptied"] as const
    for (const event of resumeEvents) video?.addEventListener(event, resume)
    for (const event of stopEvents) video?.addEventListener(event, stop)
    video?.addEventListener("timeupdate", paint)
    resume()
    return () => {
      disposed = true; stop(); observer.disconnect(); draw.current = null
      for (const event of resumeEvents) video?.removeEventListener(event, resume)
      for (const event of stopEvents) video?.removeEventListener(event, stop)
      video?.removeEventListener("timeupdate", paint)
    }
  }, [player, start, end])

  return <span ref={marker} className="strip-playhead" aria-hidden="true" />
}
