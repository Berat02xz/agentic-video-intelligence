import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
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
  const [revision, setRevision] = useState(0)
  const retryProject = useRef("")
  const [result, setResult] = useState<{ id: string; color: string; samples: number; status: string }>({ id: "", color: DEFAULT_ACCENT, samples: 0, status: "Waiting for frames" })
  const plan = useMemo(() => video ? projectAccentPlan(video, scenes) : null, [video?.video_id, video?.source_path, scenes])
  useLayoutEffect(() => {
    // Project changes restore their cached color immediately, including in portals.
    const saved = validAccentTheme(video?.accent_theme) ? video!.accent_theme : video ? savedAccent(video.video_id) : null
    applyProjectAccent(saved?.color || DEFAULT_ACCENT)
    setResult({ id: video?.video_id || "", color: saved?.color || DEFAULT_ACCENT, samples: saved?.sample_count || 0, status: saved ? "Saved accent" : "Waiting for frames" })
  }, [video?.video_id]) // Metadata updates and extraction apply without resetting the project.
  useEffect(() => {
    if (!video || !ready || !plan?.expected) return
    const controller = new AbortController()
    const { signal } = controller
    const persist = async (theme: AccentTheme) => {
      try { await onAccent(video.video_id, theme, signal) } catch { /* Local cache keeps the project stable if saving is unavailable. */ }
    }
    const cached = retryProject.current === video.video_id ? null : validAccentTheme(video.accent_theme, plan.sourceKey) ? video.accent_theme : savedAccent(video.video_id, plan.sourceKey)
    if (cached) {
      applyProjectAccent(cached.color)
      setResult({ id: video.video_id, color: cached.color, samples: cached.sample_count, status: "Saved accent" })
      if (!validAccentTheme(video.accent_theme, plan.sourceKey)) void persist(cached)
    } else {
      setResult(previous => ({ ...previous, status: "Sampling 20 frames" }))
      void extractProjectAccent(video, plan, signal).then(theme => {
        if (signal.aborted) return
        retryProject.current = ""
        if (!theme) { setResult(previous => ({ ...previous, status: "Frames unavailable — retry" })); return }
        applyProjectAccent(theme.color)
        setResult({ id: video.video_id, color: theme.color, samples: theme.sample_count, status: theme.sample_count === plan.expected ? "Automatic accent" : "Partial sample — retry" })
        // Incomplete attempts can be retried on a later visit instead of cached forever.
        if (theme.sample_count !== plan.expected) return
        try { localStorage.setItem(storageKey(video.video_id), JSON.stringify(theme)) } catch { /* Server persistence still works. */ }
        void persist(theme)
      }).catch(() => { if (!signal.aborted) setResult(previous => ({ ...previous, status: "Frames unavailable — retry" })) })
    }
    return () => controller.abort()
  }, [video?.video_id, video?.accent_theme?.color, video?.accent_theme?.sample_count, video?.accent_theme?.source_key, plan, ready, onAccent, revision])
  useEffect(() => () => applyProjectAccent(DEFAULT_ACCENT), [])
  return { ...result, recompute: () => {
    if (!video || !ready) return
    retryProject.current = video.video_id
    try { localStorage.removeItem(storageKey(video.video_id)) } catch { /* Retry still ignores server cache. */ }
    setRevision(value => value + 1)
  } }
}
