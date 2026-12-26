import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle } from "lucide-react"
import { BorderBeam } from "border-beam"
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
import { DEFAULT_DEBUG, previewProcessing, WorkspaceSettings, type ServiceTier, type WorkspaceDebug } from "@/components/workspace-settings"
import { applyProjectAccent } from "@/lib/project-accent"
import { useProjectAccent } from "@/hooks/use-project-accent"
import { useReducedMotion } from "@/hooks/use-reduced-motion"
import { useSceneSearch } from "@/hooks/use-scene-search"
import { useAgentSearch, type AgentEvent, type AgentState } from "@/hooks/use-agent-search"
import { useProcessingStatus } from "@/hooks/use-processing-status"
import { uploadVideoFile, type UploadProgress } from "@/lib/upload-video"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { mediaUrl, prepareScenes, readJson, sceneAtTime,
  type AccentTheme, type Face, type ProcessingStatus, type Registry, type Scene, type Snapshot, type Video } from "@/lib/video"


type Preferences = { theme: string; autoplay: boolean; serviceTier: ServiceTier }
function initialPreferences(): Preferences {
  const result: Preferences = { theme: "dark", autoplay: false, serviceTier: "standard" }
  try {
    const saved = JSON.parse(localStorage.getItem("video-context-studio") || "{}")
    if (saved.theme === "light" || saved.theme === "dark") result.theme = saved.theme
    if (typeof saved.autoplay === "boolean") result.autoplay = saved.autoplay
    if (saved.serviceTier === "flex" || saved.serviceTier === "standard") result.serviceTier = saved.serviceTier
  } catch { /* Keep defaults when storage is unavailable. */ }
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) result.autoplay = false
  return result
}

export default function App() {
  const [preferences, setPreferences] = useState(initialPreferences)
  const reducedMotion = useReducedMotion()
  const [view, setView] = useState("explorer")
  const [panel, setPanel] = useState<WorkspacePanel>("")
  const [playbackTime, setPlaybackTime] = useState(0)
  const [videos, setVideos] = useState<Video[]>([])
  const [videoId, setVideoId] = useState("")
  const [pendingProjectId, setPendingProjectId] = useState("")
  const [processingBusy, setProcessingBusy] = useState(false)
  const [debug, setDebug] = useState<WorkspaceDebug>(DEFAULT_DEBUG)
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
  const agentSearch = useAgentSearch(videoId)
  const questionContext = useRef<{ sceneId: string | null; time: number } | null>(null)

  useEffect(() => {
    document.documentElement.classList.toggle("dark", preferences.theme === "dark")
    document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", preferences.theme)
    try { localStorage.setItem("video-context-studio", JSON.stringify(preferences)) } catch { /* Session preferences remain available. */ }
  }, [preferences])
  useEffect(() => {
    const syncTheme = (event: StorageEvent) => {
      if (event.key !== "video-context-studio") return
      try {
        const saved = JSON.parse(event.newValue || "{}")
        if (saved.theme === "light" || saved.theme === "dark") {
          setPreferences(previous => previous.theme === saved.theme ? previous : { ...previous, theme: saved.theme })
        }
      } catch { /* Ignore malformed preferences from another tab. */ }
    }
    window.addEventListener("storage", syncTheme)
    return () => window.removeEventListener("storage", syncTheme)
  }, [])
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
      setDebug(current => current.status === "live" ? current : { ...current, status: "live" }); setVideoId(pendingProjectId); setPendingProjectId("")
    }) })
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second) }
  }, [pendingProjectId])
  useEffect(() => {
    if (!video && !dataProject.current) return
    const controller = new AbortController()
    const nextId = video?.video_id || ""
    const switching = dataProject.current !== nextId
    dataProject.current = nextId
    setLoading(switching || !scenes.length); setError("")
    if (switching) {
      questionContext.current = null
      setLoadedProjectId(""); setScenes([]); setSeekRequest(null); setRegistry({ characters: [] }); currentId.current = ""
      setQuery(""); setCharacters([]); setScope("all"); setMode("video"); setLoopSceneId(null); setActiveId(""); setPlaybackTime(0); setPanel(""); setView("explorer")
    }
    if (!video || !hasFrames) { setLoadedProjectId(nextId); setLoading(false); return () => controller.abort() }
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
    setDebug(current => current.status === "live" ? current : { ...current, status: "live" }); setPendingProjectId("")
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
  const deleteProject = useCallback(async (id: string) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "DELETE" })
    if (!response.ok) {
      const detail = await response.json().catch(() => null)
      throw new Error(detail?.error || `Could not delete project (HTTP ${response.status}).`)
    }
    const remaining = videos.filter(item => item.video_id !== id)
    setVideos(previous => previous.filter(item => item.video_id !== id))
    if (id === videoId) {
      setPendingProjectId("")
      setVideoId(remaining[0]?.video_id || "")
      setDebug(previous => ({ ...previous, status: "live" }))
    }
  }, [videos, videoId])
  const saveAccent = useCallback(async (id: string, accent: AccentTheme, signal: AbortSignal) => {
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}`, { method: "PATCH", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ accent_theme: accent }) })
    if (!response.ok) throw new Error("Could not save project accent")
    const data: { accent_theme: AccentTheme } = await response.json()
    if (!signal.aborted) setVideos(previous => previous.map(item => item.video_id === id ? { ...item, accent_theme: data.accent_theme } : item))
  }, [])
  const accent = useProjectAccent(video, scenes, !loading && loadedProjectId === videoId, saveAccent)
  useEffect(() => { applyProjectAccent(debug.color || accent.color, preferences.theme === "light") }, [debug.color, accent.color, videoId, preferences.theme])
  const updateProcessing = useCallback((id: string, processing: ProcessingStatus, incoming?: Video) => {
    setVideos(previous => previous.map(item => item.video_id === id ? { ...item, processing,
      has_analysis: incoming?.has_analysis ?? item.has_analysis, has_characters: incoming?.has_characters ?? item.has_characters,
      has_scenes: incoming?.has_scenes || item.has_scenes, scene_count: incoming?.scene_count || item.scene_count } : item))
  }, [])
  useProcessingStatus(video, updateProcessing)
  const resumeProcessing = useCallback(async (id: string, stage: string) => {
    const body = stage === "analysis" ? { stage, service_tier: preferences.serviceTier } : { stage }
    const response = await fetch(`/api/videos/${encodeURIComponent(id)}/process`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    const data = await response.json().catch(() => null)
    if (!response.ok || !data?.processing) throw new Error(data?.error || (response.status === 404
      ? "Processing is unavailable on this server. Restart the local app to load the update." : "Could not start processing."))
    updateProcessing(id, data.processing)
  }, [preferences.serviceTier, updateProcessing])

  const scenesById = useMemo(() => new Map(scenes.map(scene => [scene.source.scene_id, scene])), [scenes])
  const scene = scenesById.get(activeId) || scenes[0]
  const references = useMemo(() => new Map(registry.characters.map(item => [item.character_id, item.reference_path])), [registry])
  const agent: AgentState = useMemo(() => {
    if (debug.agent === "live") return agentSearch.state
    const ids = scenes.slice(0, 3).map(s => s.source.scene_id)
    const previewEvents: AgentEvent[] = [
      { phase: "preparing", label: "Reading saved evidence", seconds: 0 },
      { phase: "waiting", label: "Waiting for response", seconds: .2, round: 1 },
      { phase: "tool", label: "Reading scene context", seconds: 1.4, tool: "get_segment_context", call_id: "preview_call", arguments: { scene_id: ids[0] || "scene_0001", neighbors: 1 } },
    ]
    if (debug.agent === "thinking") return { phase: "thinking", preview: true, activity: previewEvents[0], events: previewEvents.slice(0, 1) }
    if (debug.agent === "tool") return { phase: "thinking", preview: true, activity: previewEvents[2], events: previewEvents }
    previewEvents.push({ phase: "tool_result", label: "Read 2 scenes", seconds: 1.5, tool: "get_segment_context", call_id: "preview_call", scene_count: 2, characters: 2400 },
      { phase: "waiting", label: "Waiting for response", seconds: 1.6, round: 2 })
    if (debug.agent === "waiting") return { phase: "thinking", preview: true, activity: previewEvents[4], events: previewEvents }
    if (debug.agent === "error") return { phase: "error", error: "Search could not finish. Try a narrower question.", preview: true }
    return { phase: debug.agent, preview: true, events: previewEvents, result: { kind: debug.agent, scene_ids: ids,
      text: debug.agent === "scenes" ? "These scenes match the room in the current scene." : `The saved evidence places the event in ${ids[0] || "the current scene"}. ${ids[1] ? `The next appearance is ${ids[1]}.` : ""} These references open the original moments in your video.` } }
  }, [debug.agent, agentSearch.state, scenes])
  const agentFilterIds = useMemo(() => {
    if (!agent.result) return null
    const ids = new Set(agent.result.scene_ids)
    for (const match of agent.result.text.matchAll(/\bscene_[A-Za-z0-9_-]+\b/g)) ids.add(match[0])
    if (agent.phase === "scenes" || ids.size > 0) return ids
    return null
  }, [agent.phase, agent.result])
  const agentCandidates = useMemo(() => {
    if (!agentFilterIds) return scenes
    return scenes.filter(s => agentFilterIds.has(s.source.scene_id))
  }, [scenes, agentFilterIds])
  const { filtered, counts, appliedQuery, appliedFilters: localFilters, pending: searchPending } = useSceneSearch(agentCandidates, agent.result ? "" : query, characters, scope)
  const appliedFilters = localFilters || Boolean(agentFilterIds)
  const statusPreview = useMemo(() => previewProcessing(debug), [debug])
  const hasFilters = Boolean(query.trim() || characters.length || scope !== "all" || agent.result)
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
  const resetFilters = useCallback(() => { agentSearch.clear(); questionContext.current = null; setQuery(""); setCharacters([]); setScope("all"); setDebug(previous => ({ ...previous, hideTimeline: false, agent: "live" })) }, [agentSearch.clear])
  const revealTimeline = useCallback(() => setDebug(previous => previous.hideTimeline ? { ...previous, hideTimeline: false } : previous), [])
  const changeQuery = useCallback((value: string) => {
    if (!query.trim() || agent.result) questionContext.current = { sceneId: currentId.current || null, time: media.current?.currentTime ?? playbackTime }
    agentSearch.clear(); setDebug(previous => previous.agent === "live" ? previous : { ...previous, agent: "live" })
    if (!value.trim()) questionContext.current = null
    setQuery(value); if (value.trim()) revealTimeline()
  }, [query, agent.result, agentSearch.clear, revealTimeline, playbackTime])
  const sendAgent = useCallback(() => {
    if (!query.trim() || loading || processingBusy || switchingProject || debug.agent !== "live") return
    const context = questionContext.current || { sceneId: currentId.current || null, time: media.current?.currentTime ?? playbackTime }
    setCharacters([]); setScope("all"); setPanel(""); setView("explorer"); revealTimeline(); media.current?.pause()
    void agentSearch.send(query, context.sceneId, context.time)
  }, [query, loading, processingBusy, switchingProject, debug.agent, playbackTime, revealTimeline, agentSearch.send])
  const goToAgentScene = useCallback((id: string) => {
    const target = scenesById.get(id)
    if (!target) return
    setCharacters([]); setScope("all"); setPanel(""); setView("explorer"); revealTimeline(); selectScene(target)
  }, [scenesById, revealTimeline, selectScene])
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

  const showAgentBeam = agent.phase === "thinking" && debug.beam.enabled && !debug.reducedMotion && !reducedMotion
  const timelineAvailable = hasFrames && !loading && scenes.length > 0
  const timelineHidden = !timelineAvailable || debug.hideTimeline
  return <TooltipProvider><div className="studio-shell" data-timeline-hidden={timelineHidden}>
    {showAgentBeam && <BorderBeam className="video-agent-beam-outer" size="pulse-outside" brightness={1.9} glowSize={1.4} aria-hidden="true"
      style={{ position: "absolute", inset: "var(--canvas-border) var(--canvas-border) calc(var(--footer-height) + var(--canvas-border))", zIndex: 0, pointerEvents: "none", borderRadius: "calc(var(--radius-shell) - var(--canvas-border))" }}
      css={`[data-beam="{id}"].video-agent-beam-outer::before, [data-beam="{id}"].video-agent-beam-outer [data-beam-bloom] { transform: none; }`}>
      <div className="video-agent-beam-shape" />
    </BorderBeam>}
    <div className="video-studio" data-panel-open={Boolean(panel)} data-preparing={preparing} data-status-position={debug.position} data-reduced-motion={debug.reducedMotion} data-switching={switchingProject} data-timeline-hidden={timelineHidden} data-video-blur={debug.blurVideo === null ? "auto" : debug.blurVideo ? "on" : "off"}>
    <main className="canvas-frame" aria-label="Video analysis canvas">
      {showAgentBeam &&
        <BorderBeam className="video-agent-beam" size="pulse-inner" brightness={2.1} saturation={1.5} glowSize={1.4} aria-hidden="true"
          style={{ position: "absolute", inset: 0, zIndex: 6, pointerEvents: "none", borderRadius: "inherit" }}
          css={`[data-beam="{id}"].video-agent-beam { --pulse-glow-sx: 4; --pulse-glow-sy: 4; --beam-inner-opacity: 1.8; }
            [data-beam="{id}"].video-agent-beam::after { padding: 2px; }`}>
          <div className="video-agent-beam-shape" />
        </BorderBeam>}
      {preparing && video ? <AmbientVideo key={video.video_id} video={video} playbackHost={previewPlaybackHost} /> : loading || (video && loadedProjectId !== videoId && !error) ? <Skeleton className="canvas-loading" /> : video && scene ? <VideoPlayer key={videoId} video={video} scenes={scenes} timelineScenes={filtered} loopSceneId={loopSceneId} scene={scene}
        mode={(view === "explorer" && !panel && !processingBusy) || view === "settings" ? mode : "inactive"} autoplay={preferences.autoplay} fit={false}
        seekRequest={seekRequest} onMode={setMode} onTime={updateTime} onFace={faceSelected}
        controlsHosts={controlsHosts} mediaRef={media} />
        : <div className="canvas-empty"><p>{videos.length || error ? "No video available" : "No projects"}</p></div>}
      {scene && !switchingProject && video?.has_analysis !== false && <SceneInfo key={`context-${videoId}`} scene={scene} query={appliedQuery} videoId={videoId} references={references} onCharacter={filterCharacter} onSearch={searchContextWord} showRawJson={debug.showRawJson} />}
      {error && <Alert variant="destructive" className="canvas-error"><AlertCircle /><AlertTitle>Could not load analysis</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      {view === "settings" && <WorkspaceSettings tier={preferences.serviceTier} onTier={serviceTier => setPreferences(current => ({ ...current, serviceTier }))} whiteMode={preferences.theme === "light"} onWhiteModeChange={enabled => setPreferences(previous => ({ ...previous, theme: enabled ? "light" : "dark" }))} videoId={videoId} debug={debug} onChange={setDebug} onReset={() => setDebug(DEFAULT_DEBUG)} accent={accent} frames={loadedProjectId === videoId ? scenes.length : 0} loading={loading} job={video?.processing} onPlaybackHost={setPreviewPlaybackHost} preparing={preparing} agentState={agentSearch.state} />}
    </main>
    <WorkspaceDock panel={panel} onClose={closePanel} joined={!timelineHidden && debug.position !== "center"} header={<SiteHeader videos={videos} videoId={videoId} onVideo={selectProject} onUpload={uploadVideo} onRename={renameProject} onDelete={deleteProject} onResume={resumeProcessing} loading={switchingProject} preview={statusPreview} reducedMotion={debug.reducedMotion} onActivityChange={setProcessingBusy}
        search={{ query, onQuery: changeQuery, searchRef: search, resultCount: filtered.length, totalCount: scenes.length, filtered: hasFilters,
          navigation: <AppSidebar view={view} panel={panel} characters={characters} onView={changeView} onPanel={openPanel} />,
          pending: searchPending, onReset: resetFilters, disabled: loading || !scene, controlsVisible: Boolean(hasFrames && !preparing && !loading && scene), panelOpen: Boolean(panel),
          onPlayHost: setPlayHost, onActionsHost: setActionsHost, characterCount: characters.length, beam: debug.beam,
          timelineVisible: !timelineHidden, onHideTimeline: hideTimeline,
          agent, onSend: sendAgent, onDismissAgent: resetFilters, agentScenes: scenesById, onAgentScene: goToAgentScene }} />} timeline={timelineAvailable && (!timelineHidden || panel === "characters") && <SceneTimeline active={!panel || panel === "characters"} key={`timeline-${videoId}`} scenes={filtered} total={scenes.length} searchActive={Boolean(appliedQuery.trim()) || Boolean(agentFilterIds)} scene={scene} time={playbackTime} videoId={videoId} loopSceneId={loopSceneId} onSelect={selectScene} onLoop={loopScene} onSeek={seekTo} onReset={resetFilters} player={media} />}>
      {activePanel => activePanel === "scenes" ? <SceneBrowser scenes={filtered} total={scenes.length} videoId={videoId} activeId={scene?.source.scene_id || ""} loading={loading}
        searchActive={Boolean(appliedQuery.trim()) || Boolean(agentFilterIds)} characters={characters} scope={scope} counts={counts} pending={searchPending}
        onScope={value => { revealTimeline(); setScope(value) }} onCharacter={filterCharacter} onSelect={selectScene} onReset={resetFilters} />
        : activePanel === "characters" ? <CharacterWeb scenes={scenes} videoId={videoId} references={references} selected={characters} onCharacter={filterCharacter} />
        : <div className="dock-analytics @container/main"><div className="analysis-heading"><h1>Analysis overview</h1></div>
          <AnalyticsBoundary key={videoId}><AnalysisOverview scenes={scenes} videoId={videoId} historyRevision={agentSearch.historyRevision} /></AnalyticsBoundary></div>}
    </WorkspaceDock>
  </div></div></TooltipProvider>
}
