import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { AlertCircle, Film, X } from "lucide-react"
import { AppSidebar } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SceneBrowser } from "@/components/scene-browser"
import { SceneTimeline } from "@/components/scene-timeline"
import { SceneInfo } from "@/components/scene-info"
import { VideoPlayer, type SeekRequest } from "@/components/video-player"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { TooltipProvider } from "@/components/ui/tooltip"
import { characterIds, hasUnknown, mediaUrl, prepareScenes, readJson, sceneAtTime, sceneFields,
  type Face, type Registry, type Scene, type Snapshot, type Video } from "@/lib/video"

const AnalysisOverview = lazy(() => import("@/components/analysis-overview"))
type Preferences = { fit: boolean; theme: string; autoplay: boolean }
function initialPreferences(): Preferences {
  const result = { fit: false, theme: "dark", autoplay: false }
  try {
    const saved = JSON.parse(localStorage.getItem("video-context-studio") || "{}")
    if (saved.theme === "light" || saved.theme === "dark") result.theme = saved.theme
    for (const key of ["fit", "autoplay"] as const) if (typeof saved[key] === "boolean") result[key] = saved[key]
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
  const [character, setCharacter] = useState("")
  const [scope, setScope] = useState("all")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const search = useRef<HTMLInputElement>(null)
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
      if (!data.videos.length) { setLoading(false); setError("No saved analysis found.") }
    }).catch(reason => { if (reason.name !== "AbortError") { setError(reason.message); setLoading(false) } })
    return () => controller.abort()
  }, [])
  const video = videos.find(item => item.video_id === videoId)
  useEffect(() => {
    if (!video) return
    const controller = new AbortController()
    setLoading(true); setError(""); setScenes([]); setSeekRequest(null); setRegistry({ characters: [] })
    setQuery(""); setCharacter(""); setScope("all"); setMode("video"); setLoopSceneId(null)
    Promise.all([
      readJson<Snapshot>(mediaUrl(video.video_id, "analysis/scenes_analysis.json")!, controller.signal),
      video.has_characters ? readJson<Registry>(mediaUrl(video.video_id, "characters.json")!, controller.signal) : Promise.resolve({ characters: [] }),
    ]).then(([data, characters]) => {
      const prepared = prepareScenes(data)
      setRegistry(characters); setScenes(prepared); setPlaybackTime(0)
      const first = prepared[0]?.source.scene_id || ""
      setActiveId(first); currentId.current = first
    }).catch(reason => { if (reason.name !== "AbortError") setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [video])

  const scene = scenes.find(item => item.source.scene_id === activeId) || scenes[0]
  const characterCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of scenes) for (const id of characterIds(item)) counts.set(id, (counts.get(id) || 0) + 1)
    return [...counts].sort(([a], [b]) => a.localeCompare(b))
  }, [scenes])
  const references = useMemo(() => new Map(registry.characters.map(item => [item.character_id, item.reference_path])), [registry])
  const searchable = useMemo(() => new Map(scenes.map(item => [item.source.scene_id, sceneFields(item).map(field => field.text).join(" ").toLowerCase()])), [scenes])
  const matching = useMemo(() => scenes.filter(item => (!query.trim() || searchable.get(item.source.scene_id)?.includes(query.trim().toLowerCase()))
    && (!character || (character === "unknown" ? hasUnknown(item) : characterIds(item).includes(character)))), [scenes, query, character, searchable])
  const inScope = (item: Scene, category: string) => category === "all" || (category === "dialogue" && item.source.dialogue_context.length > 0)
    || (category === "people" && (item.source.faces.length > 0 || Boolean(item.analysis?.characters?.length))) || (category === "unknown" && hasUnknown(item))
  const filtered = useMemo(() => matching.filter(item => inScope(item, scope)), [matching, scope])
  const hasFilters = Boolean(query.trim() || character || scope !== "all")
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
  const resetFilters = () => { setQuery(""); setCharacter(""); setScope("all") }
  function filterCharacter(id: string) { setCharacter(id); setScope("all"); setView("explorer") }
  const faceSelected = (face: Face) => filterCharacter(face.character_id || "unknown")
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
      {loading ? <Skeleton className="canvas-loading" /> : video && scene ? <VideoPlayer key={videoId} video={video} scenes={scenes} timelineScenes={filtered} loopSceneId={loopSceneId} scene={scene}
        mode={view === "explorer" ? mode : "inactive"} autoplay={preferences.autoplay} fit={preferences.fit}
        seekRequest={seekRequest} onMode={setMode} onTime={updateTime} onFace={faceSelected}
        query={query} onQuery={setQuery} searchRef={search} resultCount={filtered.length} totalCount={scenes.length} filtered={hasFilters} onReset={resetFilters} />
        : <Empty className="canvas-empty"><EmptyHeader><EmptyMedia variant="icon"><Film /></EmptyMedia><EmptyTitle>No scenes to display</EmptyTitle><EmptyDescription>Choose a saved video from the library.</EmptyDescription></EmptyHeader></Empty>}
      {scene && <SceneInfo scene={scene} query={query} videoId={videoId} references={references} onCharacter={filterCharacter} />}
      <SiteHeader videos={videos} videoId={videoId} onVideo={setVideoId} />
      <AppSidebar videoId={videoId} view={view} character={character} inspector={inspector} counts={characterCounts} references={references}
        total={scenes.length} unknown={scenes.filter(hasUnknown).length} onView={setView} onCharacter={filterCharacter} onInspector={openInspector} />
      {error && <Alert variant="destructive" className="canvas-error"><AlertCircle /><AlertTitle>Could not load analysis</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
      <section className="canvas-inspector" style={{ top: inspectorTop }} aria-label="Scene inspector" hidden={!inspector || view !== "explorer"}>
        <header className="inspector-navigation"><h2>Scenes<span>{filtered.length} / {scenes.length}</span></h2><Button variant="ghost" size="icon-sm" aria-label="Close inspector" onClick={() => setInspector("")}><X /></Button></header>
        <SceneBrowser scenes={filtered} total={scenes.length} videoId={videoId} activeId={scene?.source.scene_id || ""} loading={loading}
          query={query} character={character} scope={scope} counts={[["all", "All", matching.length], ["dialogue", "Dialogue", matching.filter(item => inScope(item, "dialogue")).length], ["people", "People", matching.filter(item => inScope(item, "people")).length], ["unknown", "Unidentified", matching.filter(hasUnknown).length]]}
          onScope={setScope} onCharacter={setCharacter} onSelect={selectScene} onReset={resetFilters} />
      </section>
      {view === "overview" && <section className="analysis-overlay @container/main" aria-label="Video analysis overview">
        <div className="analysis-heading"><h1>Analysis overview</h1><Button variant="ghost" size="icon" aria-label="Close analysis overview" onClick={() => setView("explorer")}><X /></Button></div>
        <div className="overview-content"><Suspense fallback={<Skeleton className="h-80" />}><AnalysisOverview scenes={scenes} videoId={videoId} references={references} onCharacter={filterCharacter} /></Suspense></div>
      </section>}
    </main>
    {!loading && scenes.length > 0 && <SceneTimeline scenes={filtered} total={scenes.length} query={query} scene={scene} time={playbackTime} videoId={videoId} loopSceneId={loopSceneId} onSelect={selectScene} onLoop={loopScene} onSeek={seekTo} onReset={resetFilters} />}
  </div></TooltipProvider>
}
