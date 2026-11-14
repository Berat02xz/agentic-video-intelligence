import { useEffect } from "react"
import type { ProcessingStatus, Video } from "@/lib/video"

export function useProcessingStatus(video: Video | undefined, onUpdate: (id: string, status: ProcessingStatus, video?: Video) => void) {
  useEffect(() => {
    if (!video || (!video.processing && video.has_analysis !== false) || video.processing?.status === "completed") return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>, failures = 0
    let latest = video.processing || { status: "not_started" as const, phase: "queued", label: "Ready to process", progress: null }
    async function poll() {
      try {
        const response = await fetch(`/api/videos/${encodeURIComponent(video!.video_id)}/status`, { signal: controller.signal, cache: "no-store" })
        if (!response.ok) throw new Error("Status unavailable")
        const data: { processing: ProcessingStatus | null; video?: Video } = await response.json()
        if (controller.signal.aborted) return
        if (!data.processing) throw new Error("Processing status unavailable")
        failures = 0
        latest = { ...data.processing, connection_lost: false }
        onUpdate(video!.video_id, latest, data.video)
        if (data.processing.status === "completed") return
      } catch {
        if (controller.signal.aborted) return
        failures++
        if (failures >= 3) onUpdate(video!.video_id, { ...latest, connection_lost: true })
      }
      timer = setTimeout(poll, failures ? Math.min(8000, failures * 1500) : ["queued", "running"].includes(latest.status) ? 900 : 2500)
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [video?.video_id, video?.processing?.status, onUpdate])
}
