import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle, Film } from "lucide-react"
import { AppSidebar } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SceneBrowser } from "@/components/scene-browser"
import { SceneTimeline } from "@/components/scene-timeline"
import { SceneInfo } from "@/components/scene-info"
import { WorkspaceSearch } from "@/components/workspace-search"
import { VideoPlayer, type SeekRequest } from "@/components/video-player"
import { useProjectAccent } from "@/hooks/use-project-accent"
import { useProcessingStatus } from "@/hooks/use-processing-status"
import { uploadVideoFile, type UploadProgress } from "@/lib/upload-video"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { characterIds, hasUnknown, mediaUrl, prepareScenes, readJson, sceneAtTime, sceneFields,
  type AccentTheme, type Face, type ProcessingStatus, type Registry, type Scene, type Snapshot, type Video } from "@/lib/video"

const AnalysisOverview = lazy(() => import("@/components/analysis-overview"))
type Preferences = { theme: string; autoplay: boolean }
function initialPreferences(): Preferences {
  const result = { theme: "dark", autoplay: false }
  try {
    const saved = JSON.parse(localStorage.getItem("video-context-studio") || "{}")
    if (saved.theme === "light" || saved.theme === "dark") result.theme = saved.theme
    if (typeof saved.autoplay === "boolean") result.autoplay = saved.autoplay
  } catch { /* Keep defaults when storage is unavailable. */ }
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) result.autoplay = false
  return result
}

export default function App() {
  const [preferences, setPreferences] = useState(initialPreferences)
  const [view, setView] = useState("explorer")
  const [inspector, setInspector] = useState("")
  const [inspectorTop, setInspectorTop] = useState(25)
  const [playbackTime, setPlaybackTime] = useState(0)
  const [videos, setVideos] = useState<Video[]>([])
  const [videoId, setVideoId] = useState("")
  const [registry, setRegistry] = useState<Registry>({ characters: [] })
  const [scenes, setScenes] = useState<Scene[]>([])
  const [activeId, setActiveId] = useState("")
  const [loopSceneId, setLoopSceneId] = useState<string | null>(null)
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null)
  const [mode, setMode] = useState("video")
  const [query, setQuery] = useState("")
  const [characters, setCharacters] = useState<string[]>([])
  const [scope, setScope] = useState("all")
  const [loading, setLoading] = useState(true)
  const [loadedProjectId, setLoadedProjectId] = useState("")
  const [error, setError] = useState("")
  const [playHost, setPlayHost] = useState<HTMLDivElement | null>(null)
  const [timeHost, setTimeHost] = useState<HTMLDivElement | null>(null)
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null)
  const controlsHosts = useMemo(() => ({ play: playHost, time: timeHost, actions: actionsHost }), [playHost, timeHost, actionsHost])
  const search = useRef<HTMLInputElement>(null)
  const media = useRef<HTMLVideoElement>(null)
  const serial = useRef(0)
  const currentId = useRef("")

  useEffect(() => {
    document.documentElement.classList.toggle("dark", preferences.theme === "dark")
    try { localStorage.setItem("video-context-studio", JSON.stringify(preferences)) } catch { /* Session preferences remain available. */ }
  }, [preferences])
  useEffect(() => {
    const controller = new AbortController()
    readJson<{ videos: Video[] }>("/api/videos", controller.signal).then(data => {
      setVideos(data.videos); setVideoId(data.videos[0]?.video_id || "")
      if (!data.videos.length) setLoading(false)
    }).catch(reason => { if (reason.name !== "AbortError") { setError(reason.message); setLoading(false) } })
    return () => controller.abort()
  }, [])
  const video = videos.find(item => item.video_id === videoId)
  useEffect(() => {
    if (!video) return
    const controller = new AbortController()
    setLoading(true); setLoadedProjectId(""); setError(""); setScenes([]); setSeekRequest(null); setRegistry({ characters: [] })
    setQuery(""); setCharacters([]); setScope("all"); setMode("video"); setLoopSceneId(null); setActiveId(""); setPlaybackTime(0); setInspector(""); setView("explorer")
    if (video.has_analysis === false) { setLoadedProjectId(video.video_id); setLoading(false); return () => controller.abort() }
    Promise.all([
      readJson<Snapshot>(mediaUrl(video.video_id, "analysis/scenes_analysis.json")!, controller.signal),
      video.has_characters ? readJson<Registry>(mediaUrl(video.video_id, "characters.json")!, controller.signal) : Promise.resolve({ characters: [] }),
    ]).then(([data, characters]) => {
      const prepared = prepareScenes(data)
      setRegistry(characters); setScenes(prepared); setPlaybackTime(0); setLoadedProjectId(video.video_id)
      const first = prepared[0]?.source.scene_id || ""
      setActiveId(first); currentId.current = first
    }).catch(reason => { if (reason.name !== "AbortError") setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [video?.video_id, video?.has_analysis, video?.has_characters])

  async function uploadVideo(file: File, onProgress: (progress: UploadProgress) => void) {
    if (!file.size || file.size > 4 * 1024 ** 3) throw new Error("Choose a non-empty video smaller than 4 GB.")
    const uploaded = await uploadVideoFile(file, onProgress)
    setVideos(previous => [...previous.filter(item => item.video_id !== uploaded.video_id), uploaded]); setVideoId(uploaded.video_id)
  }
  async function renameProject(id: string, projectName: string) {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_name: projectName }) })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.error || `Could not rename project (HTTP ${response.status}).`)
    }
    const data: { project_name: string } = await response.json()
    setVideos(previous => previous.map(item => item.video_id === id ? { ...item, project_name: data.project_name } : item))
  }
  const preparePreview = useCallback((duration: number) => {
    if (video?.has_analysis !== false || !Number.isFinite(duration) || duration <= 0) return
    const preview: Scene = { status: "imported", source: { scene_id: "scene_0001", scene_start_time: 0, scene_end_time: duration, frame_timestamp: 0, frame_path: "", faces: [], dialogue_context: [] } }
    setScenes([preview]); setActiveId(preview.source.scene_id); currentId.current = preview.source.scene_id
  }, [video?.video_id, video?.has_analysis])
  const saveAccent = useCallback(async (id: string, accent: AccentTheme, signal: AbortSignal) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "PATCH", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accent_theme: accent }) })
    if (!response.ok) throw new Error("Could not save project accent")
    const data: { accent_theme: AccentTheme } = await response.json()
    if (!signal.aborted) setVideos(previous => previous.map(item => item.video_id === id ? { ...item, accent_theme: data.accent_theme } : item))
  }, [])
  useProjectAccent(video, scenes, !loading && loadedProjectId === videoId, saveAccent)
  const updateProcessing = useCallback((id: string, processing: ProcessingStatus, incoming?: Video) => {
    setVideos(previous => previous.map(item => item.video_id === id ? { ...item, processing,
      has_analysis: incoming?.has_analysis ?? item.has_analysis, has_characters: incoming?.has_characters ?? item.has_characters } : item))
  }, [])
  useProcessingStatus(video, updateProcessing)
  async function resumeProcessing(id: string, stage: string) {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage }) })
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.processing) throw new Error(data?.error || (response.status === 404
      ? "Processing is unavailable on this server. Restart the local app to load the update." : "Could not start processing."))
    updateProcessing(id, data.processing)
  }

  const scene = scenes.find(item => item.source.scene_id === activeId) || scenes[0]
  const references = useMemo(() => new Map(registry.characters.map(item => [item.character_id, item.reference_path])), [registry])
  const searchable = useMemo(() => new Map(scenes.map(item => [item.source.scene_id, sceneFields(item).map(field => field.text).join(" ").toLowerCase()])), [scenes])
  const matching = useMemo(() => scenes.filter(item => (!query.trim() || searchable.get(item.source.scene_id)?.includes(query.trim().toLowerCase()))
    && (!characters.length || characters.some(id => id === "unknown" ? hasUnknown(item) : characterIds(item).includes(id)))), [scenes, query, characters, searchable])
  const inScope = (item: Scene, category: string) => category === "all" || (category === "dialogue" && item.source.dialogue_context.length > 0)
    || (category === "people" && (item.source.faces.length > 0 || Boolean(item.analysis?.characters?.length))) || (category === "unknown" && hasUnknown(item))
  const filtered = useMemo(() => matching.filter(item => inScope(item, scope)), [matching, scope])
  const hasFilters = Boolean(query.trim() || characters.length || scope !== "all")
  const selectScene = useCallback((item: Scene) => {
    if (loopSceneId && loopSceneId !== item.source.scene_id) setLoopSceneId(null)
    currentId.current = item.source.scene_id; setActiveId(item.source.scene_id)
    setPlaybackTime(item.source.scene_start_time)
    setSeekRequest({ time: item.source.scene_start_time, serial: ++serial.current, play: false })
  }, [loopSceneId])
  useEffect(() => {
    if (hasFilters && filtered.length && !filtered.some(item => item.source.scene_id === currentId.current)) selectScene(filtered[0])
  }, [filtered, hasFilters, selectScene])
  useEffect(() => {
    if (loopSceneId && !filtered.some(item => item.source.scene_id === loopSceneId)) setLoopSceneId(null)
  }, [filtered, loopSceneId])
  function loopScene(item: Scene) { selectScene(item); setLoopSceneId(item.source.scene_id) }
  const updateTime = useCallback((time: number) => {
    setPlaybackTime(time)
    const current = sceneAtTime(scenes, time)
    if (current && current.source.scene_id !== currentId.current) { currentId.current = current.source.scene_id; setActiveId(current.source.scene_id) }
  }, [scenes])
  const resetFilters = () => { setQuery(""); setCharacters([]); setScope("all") }
  function filterCharacter(id: string) { setCharacters(id ? [id] : []); setScope("all"); setView("explorer") }
  const faceSelected = (face: Face) => filterCharacter(face.character_id || "unknown")
  const searchContextWord = useCallback((word: string) => { setQuery(word); setView("explorer") }, [])
  function seekTo(time: number) {
    const target = sceneAtTime(scenes, time)
    if (!target) return
    if (loopSceneId && loopSceneId !== target.source.scene_id) setLoopSceneId(null)
    currentId.current = target.source.scene_id; setActiveId(target.source.scene_id); setPlaybackTime(time)
    setSeekRequest({ time, serial: ++serial.current, play: false })
  }
  function openInspector(panel: string, anchor?: HTMLElement) {
    const trigger = anchor || document.querySelector<HTMLElement>('[aria-label="Browse scenes"]')
    const canvas = trigger?.closest<HTMLElement>(".canvas-frame")
    if (trigger && canvas) setInspectorTop(Math.max(20, Math.min(trigger.getBoundingClientRect().top - canvas.getBoundingClientRect().top - canvas.clientTop, canvas.clientHeight - 178 - 320)))
    setView("explorer"); setInspector(panel)
  }
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const editing = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]")
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !editing) {
        event.preventDefault(); setView("explorer"); requestAnimationFrame(() => search.current?.focus())
      }
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="menu"], [role="listbox"]')) { setInspector(""); setView("explorer") }
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const respectMotion = () => { if (motion.matches) setPreferences(previous => ({ ...previous, autoplay: false })) }
    motion.addEventListener("change", respectMotion); document.addEventListener("keydown", keyboard)
    return () => { document.removeEventListener("keydown", keyboard); motion.removeEventListener("change", respectMotion) }
  }, [])

  return <TooltipProvider><div className="video-studio">
    <main className="canvas-frame" aria-label="Video analysis canvas">
      {loading ? <Skeleton className="canvas-loading" /> : video && (scene || video.has_analysis === false) ? <VideoPlayer key={videoId} video={video} scenes={scenes} timelineScenes={filtered} loopSceneId={loopSceneId} scene={scene}
        mode={view === "explorer" ? mode : "inactive"} autoplay={preferences.autoplay} fit={false}
        seekRequest={seekRequest} onMode={setMode} onTime={updateTime} onFace={faceSelected}
        onDuration={preparePreview} controlsHosts={controlsHosts} mediaRef={media} />
        : <Empty className="canvas-empty"><EmptyHeader><EmptyMedia variant="icon"><Film /></EmptyMedia><EmptyTitle>A little context changes everything.</EmptyTitle><EmptyDescription>Add a video with the + above, or choose a project to find your next moment.</EmptyDescription></EmptyHeader></Empty>}
      {scene && video?.has_analysis !== false && <SceneInfo key={`context-${videoId}`} scene={scene} query={query} videoId={videoId} references={references} onCharacter={filterCharacter} onSearch={searchContextWord} />}
      <SiteHeader videos={videos} videoId={videoId} onVideo={setVideoId} onUpload={uploadVideo} onRename={renameProject} onResume={resumeProcessing} />
      <AppSidebar videoId={videoId} references={references} view={view} characters={characters} inspector={view === "explorer" ? inspector : ""} scenes={scenes} onView={setView} onCharacter={filterCharacter} onInspector={openInspector} />
      {error && <Alert variant="destructive" className="canvas-error"><AlertCircle /><AlertTitle>Could not load analysis</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      <section className="canvas-inspector" style={{ top: inspectorTop }} aria-label="Scene inspector" hidden={!inspector || view !== "explorer"}>
        <SceneBrowser scenes={filtered} total={scenes.length} videoId={videoId} activeId={scene?.source.scene_id || ""} loading={loading}
          query={query} characters={characters} scope={scope} counts={[["all", "All", matching.length], ["dialogue", "Dialogue", matching.filter(item => inScope(item, "dialogue")).length], ["people", "People", matching.filter(item => inScope(item, "people")).length], ["unknown", "Unidentified", matching.filter(hasUnknown).length]]}
          onScope={setScope} onCharacter={filterCharacter} onSelect={selectScene} onReset={resetFilters} />
      </section>
      {view === "overview" && <section className="analysis-overlay @container/main" aria-label="Video analysis overview">
        <div className="analysis-heading"><h1>Analysis overview</h1></div>
        <div className="overview-content"><Suspense fallback={<Skeleton className="h-80" />}><AnalysisOverview scenes={scenes} videoId={videoId} references={references} onCharacter={filterCharacter} /></Suspense></div>
      </section>}
      {!loading && scenes.length > 0 && <SceneTimeline key={`timeline-${videoId}`} scenes={filtered} total={scenes.length} query={query} scene={scene} time={playbackTime} videoId={videoId} loopSceneId={loopSceneId} onSelect={selectScene} onLoop={loopScene} onSeek={seekTo} onReset={resetFilters} player={media} />}
    </main>
    <WorkspaceSearch query={query} onQuery={setQuery} searchRef={search} resultCount={filtered.length} totalCount={scenes.length} filtered={hasFilters} onReset={resetFilters} disabled={loading || !scene || video?.has_analysis === false} onPlayHost={setPlayHost} onTimeHost={setTimeHost} onActionsHost={setActionsHost} characterCount={characters.length} />
  </div></TooltipProvider>
}
