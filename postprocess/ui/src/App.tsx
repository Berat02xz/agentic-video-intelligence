import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle, Film } from "lucide-react"
import { AppSidebar } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SceneBrowser } from "@/components/scene-browser"
import { SceneTimeline } from "@/components/scene-timeline"
import { WorkspaceDock, type WorkspacePanel } from "@/components/workspace-dock"
import { CharacterWeb } from "@/components/character-web"
import { SceneInfo } from "@/components/scene-info"
import { VideoPlayer, type SeekRequest } from "@/components/video-player"
import { AmbientVideo } from "@/components/ambient-video"
import AnalysisOverview from "@/components/analysis-overview"
import { AnalyticsBoundary } from "@/components/analytics-boundary"
import { DEFAULT_DEBUG, previewProcessing, WorkspaceSettings } from "@/components/workspace-settings"
import { applyProjectAccent } from "@/lib/project-accent"
import { useProjectAccent } from "@/hooks/use-project-accent"
import { useSceneSearch } from "@/hooks/use-scene-search"
import { useProcessingStatus } from "@/hooks/use-processing-status"
import { uploadVideoFile, type UploadProgress } from "@/lib/upload-video"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mediaUrl, prepareScenes, readJson, sceneAtTime,
  type AccentTheme, type Face, type ProcessingStatus, type Registry, type Scene, type Snapshot, type Video } from "@/lib/video"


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
  const [panel, setPanel] = useState<WorkspacePanel>("")
  const [playbackTime, setPlaybackTime] = useState(0)
  const [videos, setVideos] = useState<Video[]>([])
  const [videoId, setVideoId] = useState("")
  const [pendingProjectId, setPendingProjectId] = useState("")
  const [processingBusy, setProcessingBusy] = useState(false)
  const [debug, setDebug] = useState(DEFAULT_DEBUG)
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
  const [actionsHost, setActionsHost] = useState<HTMLDivElement | null>(null)
  const [previewPlaybackHost, setPreviewPlaybackHost] = useState<HTMLDivElement | null>(null)
  const controlsHosts = useMemo(() => ({ play: playHost, time: null, actions: actionsHost, preview: previewPlaybackHost }), [playHost, actionsHost, previewPlaybackHost])
  const search = useRef<HTMLInputElement>(null)
  const media = useRef<HTMLVideoElement>(null)
  const serial = useRef(0)
  const currentId = useRef("")
  const dataProject = useRef("")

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
  const hasFrames = Boolean(video && (video.has_analysis !== false || video.has_scenes))
  const preparing = Boolean(video && !hasFrames)
  const switchingProject = Boolean(pendingProjectId || (video && !error && loadedProjectId !== videoId))
  const selectProject = useCallback((id: string) => {
    setPendingProjectId(id === videoId ? "" : id)
  }, [videoId])
  useEffect(() => {
    if (!pendingProjectId) return
    // Paint the loading orb before replacing scene data, even on cached projects.
    let second = 0
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => {
      setDebug(DEFAULT_DEBUG); setVideoId(pendingProjectId); setPendingProjectId("")
    }) })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [pendingProjectId])
  useEffect(() => {
    if (!video) return
    const controller = new AbortController()
    const switching = dataProject.current !== video.video_id
    dataProject.current = video.video_id
    setLoading(switching || !scenes.length); setError("")
    if (switching) {
      setLoadedProjectId(""); setScenes([]); setSeekRequest(null); setRegistry({ characters: [] }); currentId.current = ""
      setQuery(""); setCharacters([]); setScope("all"); setMode("video"); setLoopSceneId(null); setActiveId(""); setPlaybackTime(0); setPanel(""); setView("explorer")
    }
    if (!hasFrames) { setLoadedProjectId(video.video_id); setLoading(false); return () => controller.abort() }
    Promise.all([
      readJson<Snapshot>(video.has_analysis === false ? `/api/videos/${encodeURIComponent(video.video_id)}/scenes` : mediaUrl(video.video_id, "analysis/scenes_analysis.json")!, controller.signal),
      video.has_characters ? readJson<Registry>(mediaUrl(video.video_id, "characters.json")!, controller.signal) : Promise.resolve({ characters: [] }),
    ]).then(([data, characters]) => {
      if (controller.signal.aborted) return
      const prepared = prepareScenes(data)
      setRegistry(characters); setScenes(prepared); setLoadedProjectId(video.video_id)
      if (!prepared.some(item => item.source.scene_id === currentId.current)) {
        const first = prepared[0]?.source.scene_id || ""
        setActiveId(first); currentId.current = first; setPlaybackTime(0)
      }
    }).catch(reason => { if (reason.name !== "AbortError") setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [video?.video_id, video?.has_analysis, video?.has_characters, video?.has_scenes])

  const uploadVideo = useCallback(async (file: File, onProgress: (progress: UploadProgress) => void) => {
    if (!file.size || file.size > 4 * 1024 ** 3) throw new Error("Choose a non-empty video smaller than 4 GB.")
    const uploaded = await uploadVideoFile(file, onProgress)
    setDebug(DEFAULT_DEBUG); setPendingProjectId("")
    setVideos(previous => [...previous.filter(item => item.video_id !== uploaded.video_id), uploaded]); setVideoId(uploaded.video_id)
  }, [])
  const renameProject = useCallback(async (id: string, projectName: string) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ project_name: projectName }) })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.error || `Could not rename project (HTTP ${response.status}).`)
    }
    const data: { project_name: string } = await response.json()
    setVideos(previous => previous.map(item => item.video_id === id ? { ...item, project_name: data.project_name } : item))
  }, [])
  const saveAccent = useCallback(async (id: string, accent: AccentTheme, signal: AbortSignal) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "PATCH", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accent_theme: accent }) })
    if (!response.ok) throw new Error("Could not save project accent")
    const data: { accent_theme: AccentTheme } = await response.json()
    if (!signal.aborted) setVideos(previous => previous.map(item => item.video_id === id ? { ...item, accent_theme: data.accent_theme } : item))
  }, [])
  const accent = useProjectAccent(video, scenes, !loading && loadedProjectId === videoId, saveAccent)
  useEffect(() => { applyProjectAccent(debug.color || accent.color) }, [debug.color, accent.color, videoId])
  const updateProcessing = useCallback((id: string, processing: ProcessingStatus, incoming?: Video) => {
    setVideos(previous => previous.map(item => item.video_id === id ? { ...item, processing,
      has_analysis: incoming?.has_analysis ?? item.has_analysis, has_characters: incoming?.has_characters ?? item.has_characters,
      has_scenes: incoming?.has_scenes || item.has_scenes, scene_count: incoming?.scene_count || item.scene_count } : item))
  }, [])
  useProcessingStatus(video, updateProcessing)
  const resumeProcessing = useCallback(async (id: string, stage: string) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage }) })
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.processing) throw new Error(data?.error || (response.status === 404
      ? "Processing is unavailable on this server. Restart the local app to load the update." : "Could not start processing."))
    updateProcessing(id, data.processing)
  }, [updateProcessing])

  const scenesById = useMemo(() => new Map(scenes.map(scene => [scene.source.scene_id, scene])), [scenes])
  const scene = scenesById.get(activeId) || scenes[0]
  const references = useMemo(() => new Map(registry.characters.map(item => [item.character_id, item.reference_path])), [registry])
  const { filtered, counts, appliedQuery, appliedFilters, pending: searchPending } = useSceneSearch(scenes, query, characters, scope)
  const statusPreview = useMemo(() => previewProcessing(debug), [debug])
  const hasFilters = Boolean(query.trim() || characters.length || scope !== "all")
  const selectScene = useCallback((item: Scene) => {
    if (loopSceneId && loopSceneId !== item.source.scene_id) setLoopSceneId(null)
    currentId.current = item.source.scene_id; setActiveId(item.source.scene_id)
    setPlaybackTime(item.source.scene_start_time)
    setSeekRequest({ time: item.source.scene_start_time, serial: ++serial.current, play: false })
  }, [loopSceneId])
  useEffect(() => {
    if (appliedFilters && filtered.length && !filtered.some(item => item.source.scene_id === currentId.current)) selectScene(filtered[0])
  }, [filtered, appliedFilters, selectScene])
  useEffect(() => {
    if (loopSceneId && !filtered.some(item => item.source.scene_id === loopSceneId)) setLoopSceneId(null)
  }, [filtered, loopSceneId])
  const loopScene = useCallback((item: Scene) => { selectScene(item); setLoopSceneId(item.source.scene_id) }, [selectScene])
  const updateTime = useCallback((time: number) => {
    setPlaybackTime(time)
    const current = sceneAtTime(scenes, time)
    if (current && current.source.scene_id !== currentId.current) { currentId.current = current.source.scene_id; setActiveId(current.source.scene_id) }
  }, [scenes])
  const resetFilters = useCallback(() => { setQuery(""); setCharacters([]); setScope("all"); setDebug(previous => previous.hideTimeline ? { ...previous, hideTimeline: false } : previous) }, [])
  const revealTimeline = useCallback(() => setDebug(previous => previous.hideTimeline ? { ...previous, hideTimeline: false } : previous), [])
  const changeQuery = useCallback((value: string) => { setQuery(value); if (value.trim()) revealTimeline() }, [revealTimeline])
  const hideTimeline = useCallback(() => { setDebug(previous => ({ ...previous, hideTimeline: true })); search.current?.focus({ preventScroll: true }) }, [])
  const filterCharacter = useCallback((id: string) => { revealTimeline(); setCharacters(id ? [id] : []); setScope("all"); setPanel(current => current === "characters" ? current : ""); setView("explorer") }, [revealTimeline])
  const faceSelected = useCallback((face: Face) => filterCharacter(face.character_id || "unknown"), [filterCharacter])
  const searchContextWord = useCallback((word: string) => { changeQuery(word); setPanel(""); setView("explorer") }, [changeQuery])
  const seekTo = useCallback((time: number) => {
    const target = sceneAtTime(scenes, time)
    if (!target) return
    if (loopSceneId && loopSceneId !== target.source.scene_id) setLoopSceneId(null)
    currentId.current = target.source.scene_id; setActiveId(target.source.scene_id); setPlaybackTime(time)
    setSeekRequest({ time, serial: ++serial.current, play: false })
  }, [scenes, loopSceneId])
  const openPanel = useCallback((next: WorkspacePanel) => { setView("explorer"); setPanel(next) }, [])
  const changeView = useCallback((next: string) => { setPanel(""); setView(next) }, [])
  const closePanel = useCallback(() => {
    setPanel("")
    document.querySelector<HTMLButtonElement>('.canvas-tool[aria-expanded="true"]')?.focus()
  }, [])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      const editing = event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]")
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !editing) {
        event.preventDefault(); setView("explorer"); requestAnimationFrame(() => search.current?.focus())
      }
      // A focused tooltip can consume Escape; only nested menus should keep the dock open.
      if (event.key === "Escape" && !document.querySelector('[role="menu"], [role="listbox"], [data-project-menu][data-open="true"]')) { closePanel(); setView("explorer") }
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const respectMotion = () => { if (motion.matches) setPreferences(previous => ({ ...previous, autoplay: false })) }
    motion.addEventListener("change", respectMotion); document.addEventListener("keydown", keyboard)
    return () => { document.removeEventListener("keydown", keyboard); motion.removeEventListener("change", respectMotion) }
  }, [closePanel])

  return <TooltipProvider><div className="video-studio" data-panel-open={Boolean(panel)} data-preparing={preparing} data-status-position={debug.position} data-reduced-motion={debug.reducedMotion} data-switching={switchingProject} data-timeline-hidden={debug.hideTimeline} data-video-blur={debug.blurVideo === null ? "auto" : debug.blurVideo ? "on" : "off"}>
    <main className="canvas-frame" aria-label="Video analysis canvas">
      {preparing && video ? <AmbientVideo key={video.video_id} video={video} playbackHost={previewPlaybackHost} /> : loading || (video && loadedProjectId !== videoId && !error) ? <Skeleton className="canvas-loading" /> : video && scene ? <VideoPlayer key={videoId} video={video} scenes={scenes} timelineScenes={filtered} loopSceneId={loopSceneId} scene={scene}
        mode={(view === "explorer" && !panel && !processingBusy) || view === "settings" ? mode : "inactive"} autoplay={preferences.autoplay} fit={false}
        seekRequest={seekRequest} onMode={setMode} onTime={updateTime} onFace={faceSelected}
        controlsHosts={controlsHosts} mediaRef={media} />
        : <Empty className="canvas-empty"><EmptyHeader><EmptyMedia variant="icon"><Film /></EmptyMedia><EmptyTitle>A little context changes everything.</EmptyTitle><EmptyDescription>Open the project picker to add a video or find your next moment.</EmptyDescription></EmptyHeader></Empty>}
      {scene && !switchingProject && video?.has_analysis !== false && <SceneInfo key={`context-${videoId}`} scene={scene} query={appliedQuery} videoId={videoId} references={references} onCharacter={filterCharacter} onSearch={searchContextWord} showRawJson={debug.showRawJson} />}
      {error && <Alert variant="destructive" className="canvas-error"><AlertCircle /><AlertTitle>Could not load analysis</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {view === "settings" && <WorkspaceSettings debug={debug} onChange={setDebug} onReset={() => setDebug(DEFAULT_DEBUG)} accent={accent} frames={loadedProjectId === videoId ? scenes.length : 0} loading={loading} job={video?.processing} onPlaybackHost={setPreviewPlaybackHost} preparing={preparing} />}
    </main>
    <WorkspaceDock panel={panel} onClose={closePanel} joined={!debug.hideTimeline && !preparing && debug.position !== "center"} header={<SiteHeader videos={videos} videoId={videoId} onVideo={selectProject} onUpload={uploadVideo} onRename={renameProject} onResume={resumeProcessing} loading={switchingProject} preview={statusPreview} reducedMotion={debug.reducedMotion} onActivityChange={setProcessingBusy}
        search={{ query, onQuery: changeQuery, searchRef: search, resultCount: filtered.length, totalCount: scenes.length, filtered: hasFilters,
          navigation: <AppSidebar view={view} panel={panel} characters={characters} onView={changeView} onPanel={openPanel} />,
          pending: searchPending, onReset: resetFilters, disabled: loading || !scene, controlsVisible: Boolean(hasFrames && !preparing && !loading && scene), panelOpen: Boolean(panel),
          onPlayHost: setPlayHost, onActionsHost: setActionsHost, characterCount: characters.length, beam: debug.beam,
          timelineVisible: !debug.hideTimeline && hasFrames && !loading && Boolean(scene), onHideTimeline: hideTimeline }} />} timeline={!loading && hasFrames && scenes.length > 0 && (!debug.hideTimeline || panel === "characters") && <SceneTimeline active={!panel || panel === "characters"} key={`timeline-${videoId}`} scenes={filtered} total={scenes.length} searchActive={Boolean(appliedQuery.trim())} scene={scene} time={playbackTime} videoId={videoId} loopSceneId={loopSceneId} onSelect={selectScene} onLoop={loopScene} onSeek={seekTo} onReset={resetFilters} player={media} />}>
      {activePanel => activePanel === "scenes" ? <SceneBrowser scenes={filtered} total={scenes.length} videoId={videoId} activeId={scene?.source.scene_id || ""} loading={loading}
        searchActive={Boolean(appliedQuery.trim())} characters={characters} scope={scope} counts={counts} pending={searchPending}
        onScope={value => { revealTimeline(); setScope(value) }} onCharacter={filterCharacter} onSelect={selectScene} onReset={resetFilters} />
        : activePanel === "characters" ? <CharacterWeb scenes={scenes} videoId={videoId} references={references} selected={characters} onCharacter={filterCharacter} />
        : <div className="dock-analytics @container/main"><div className="analysis-heading"><h1>Analysis overview</h1></div>
          <AnalyticsBoundary key={videoId}><AnalysisOverview scenes={scenes} videoId={videoId} references={references} onCharacter={filterCharacter} /></AnalyticsBoundary></div>}
    </WorkspaceDock>
  </div></TooltipProvider>
}
