import { useEffect, useMemo } from "react"
import { extractProjectAccent } from "@/lib/extract-project-accent"
import { applyProjectAccent, DEFAULT_ACCENT, projectAccentPlan, validAccentTheme } from "@/lib/project-accent"
import type { AccentTheme, Scene, Video } from "@/lib/video"

const storageKey = (id: string) => `video-context-accent:${id}`
function savedAccent(id: string, sourceKey?: string): AccentTheme | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(id)) || "null")
    return validAccentTheme(saved, sourceKey) ? saved : null
  } catch { return null }
}

export function useProjectAccent(video: Video | undefined, scenes: Scene[], ready: boolean,
  onAccent: (id: string, theme: AccentTheme, signal: AbortSignal) => Promise<void>) {
  const plan = useMemo(() => video ? projectAccentPlan(video, scenes) : null, [video?.video_id, video?.source_path, scenes])
  useEffect(() => {
    // Project changes restore their cached color immediately, including in portals.
    const saved = validAccentTheme(video?.accent_theme) ? video!.accent_theme : video ? savedAccent(video.video_id) : null
    applyProjectAccent(saved?.color || DEFAULT_ACCENT)
  }, [video?.video_id]) // Metadata updates and extraction apply without resetting the project.
  useEffect(() => {
    if (!video || !ready || !plan?.expected) return
    const controller = new AbortController()
    const { signal } = controller
    const persist = async (theme: AccentTheme) => {
      try { await onAccent(video.video_id, theme, signal) } catch { /* Local cache keeps the project stable if saving is unavailable. */ }
    }
    const cached = validAccentTheme(video.accent_theme, plan.sourceKey) ? video.accent_theme : savedAccent(video.video_id, plan.sourceKey)
    if (cached) {
      applyProjectAccent(cached.color)
      if (!validAccentTheme(video.accent_theme, plan.sourceKey)) void persist(cached)
    } else {
      void extractProjectAccent(video, plan, signal).then(theme => {
        if (signal.aborted || !theme) return
        applyProjectAccent(theme.color)
        // Incomplete attempts can be retried on a later visit instead of cached forever.
        if (theme.sample_count !== plan.expected) return
        try { localStorage.setItem(storageKey(video.video_id), JSON.stringify(theme)) } catch { /* Server persistence still works. */ }
        void persist(theme)
      }).catch(() => { /* Keep the usable fallback for unavailable media. */ })
    }
    return () => controller.abort()
  }, [video?.video_id, video?.accent_theme, plan, ready, onAccent])
  useEffect(() => () => applyProjectAccent(DEFAULT_ACCENT), [])
}
