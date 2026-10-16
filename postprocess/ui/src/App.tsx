import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { AlertCircle, Film, Moon, RefreshCw, Settings2, Sun } from "lucide-react"
import { AppSidebar } from "@/components/app-sidebar"
import { SiteHeader } from "@/components/site-header"
import { SceneBrowser } from "@/components/scene-browser"
import { SceneEvidence } from "@/components/scene-evidence"
import { VideoPlayer, type SeekRequest } from "@/components/video-player"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { ScrollArea } from "@/components/ui/scroll-area"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { characterIds, formatTime, hasUnknown, mediaUrl, nearestVisibleScene, prepareScenes,
  readJson, sceneAtTime, sceneName, type Face, type Registry, type Scene, type Snapshot, type Video } from "@/lib/video"

// Charts load only when the overview is opened. Playback remains a single mounted video.
const AnalysisOverview = lazy(() => import("@/components/analysis-overview"))

type Preferences = { theme: string; boxes: boolean; autoplay: boolean; scrollSync: boolean; compact: boolean }
const initialPreferences = (): Preferences => {
  const result = { theme: "light", boxes: true, autoplay: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    scrollSync: true, compact: false }
  try {
    const saved = JSON.parse(localStorage.getItem("video-context-studio") || "{}")
    if (saved?.theme === "light" || saved?.theme === "dark") result.theme = saved.theme
    for (const key of ["boxes", "autoplay", "scrollSync", "compact"] as const) if (typeof saved?.[key] === "boolean") result[key] = saved[key]
  } catch { /* Local storage may be unavailable in private browsing. */ }
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) result.autoplay = false
  return result
}

export default function App() {
  const [preferences, setPreferences] = useState(initialPreferences)
  const [view, setView] = useState("explorer")
  const [videos, setVideos] = useState<Video[]>([])
  const [videoId, setVideoId] = useState("")
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [registry, setRegistry] = useState<Registry>({ characters: [] })
  const [scenes, setScenes] = useState<Scene[]>([])
  const [activeId, setActiveId] = useState("")
  const [seekRequest, setSeekRequest] = useState<SeekRequest | null>(null)
  const [mode, setMode] = useState("video")
  const [query, setQuery] = useState("")
  const [character, setCharacter] = useState("")
  const [scope, setScope] = useState("all")
  const [status, setStatus] = useState("all")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [refresh, setRefresh] = useState(0)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const scrollTick = useRef<number | null>(null)
  const scrollBlockedUntil = useRef(0)
  const serial = useRef(0)
  const currentId = useRef("")

  const preference = useCallback(<K extends keyof Preferences>(key: K, value: Preferences[K]) => {
    setPreferences(previous => ({ ...previous, [key]: value }))
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle("dark", preferences.theme === "dark")
    try { localStorage.setItem("video-context-studio", JSON.stringify(preferences)) } catch { /* Keep session preferences. */ }
  }, [preferences])

  useEffect(() => {
    const controller = new AbortController()
    readJson<{ videos: Video[] }>("/api/videos", controller.signal).then(data => {
      setVideos(data.videos)
      setVideoId(previous => data.videos.some(video => video.video_id === previous) ? previous : data.videos[0]?.video_id || "")
      if (!data.videos.length) { setLoading(false); setSnapshot(null); setScenes([]); setActiveId(""); setError("No saved analysis found. Run preprocessing and process, then reload.") }
    }).catch(reason => { if (reason.name !== "AbortError") { setError(reason.message); setLoading(false) } })
    return () => controller.abort()
  }, [refresh])

  const video = videos.find(item => item.video_id === videoId)
  useEffect(() => {
    if (!videoId || !video) return
    const controller = new AbortController()
    setLoading(true); setError(""); setScenes([]); setSnapshot(null); setSeekRequest(null); setRegistry({ characters: [] })
    setQuery(""); setCharacter(""); setScope("all"); setStatus("all")
    Promise.all([
      readJson<Snapshot>(mediaUrl(videoId, "analysis/scenes_analysis.json")!, controller.signal),
      video.has_characters ? readJson<Registry>(mediaUrl(videoId, "characters.json")!, controller.signal) : Promise.resolve({ characters: [] }),
    ]).then(([data, characters]) => {
      const prepared = prepareScenes(data)
      setSnapshot(data); setRegistry(characters); setScenes(prepared)
      const first = prepared[0]?.source.scene_id || ""
      setActiveId(first); currentId.current = first
      if (list.current) list.current.scrollTop = 0
    }).catch(reason => { if (reason.name !== "AbortError") setError(reason.message) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
    // The selected metadata is refreshed together with the explicit reload token.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, refresh, video?.has_characters])

  const scene = scenes.find(item => item.source.scene_id === activeId) || scenes[0]
  const characterCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of scenes) for (const id of characterIds(item)) counts.set(id, (counts.get(id) || 0) + 1)
    return [...counts].sort(([a], [b]) => a.localeCompare(b))
  }, [scenes])
  const references = useMemo(() => new Map(registry.characters.map(item => [item.character_id, item.reference_path])), [registry])
  const searchable = useMemo(() => new Map(scenes.map(item => [item.source.scene_id,
    `${item.source.scene_id} ${characterIds(item).join(" ")} ${JSON.stringify(item.analysis || {})} ${item.source.dialogue_context.map(speech => speech.text).join(" ")}`.toLowerCase()])), [scenes])
  const matching = useMemo(() => scenes.filter(item => (!query.trim() || searchable.get(item.source.scene_id)?.includes(query.trim().toLowerCase()))
    && (!character || (character === "unknown" ? hasUnknown(item) : characterIds(item).includes(character)))
    && (status === "all" || item.status === status)), [scenes, query, character, status, searchable])
  const inScope = (item: Scene, category: string) => category === "all" || (category === "dialogue" && item.source.dialogue_context.length > 0)
    || (category === "people" && (item.source.faces.length > 0 || Boolean(item.analysis?.characters?.length))) || (category === "unknown" && hasUnknown(item))
  const filtered = useMemo(() => matching.filter(item => inScope(item, scope)), [matching, scope])

  const selectScene = useCallback((item: Scene) => {
    currentId.current = item.source.scene_id
    setActiveId(item.source.scene_id)
    setSeekRequest({ time: item.source.scene_start_time, serial: ++serial.current, play: preferences.autoplay })
  }, [preferences.autoplay])
  const updateTime = useCallback((time: number) => {
    const current = sceneAtTime(scenes, time)
    if (current && current.source.scene_id !== currentId.current) {
      currentId.current = current.source.scene_id
      setActiveId(current.source.scene_id)
    }
  }, [scenes])

  const resetFilters = () => { setQuery(""); setCharacter(""); setScope("all"); setStatus("all") }
  function showCurrent() {
    if (!scene) return
    if (!filtered.includes(scene)) resetFilters()
    // Programmatic navigation must not feed back into scroll-to-seek.
    scrollBlockedUntil.current = performance.now() + 700
    requestAnimationFrame(() => [...(list.current?.querySelectorAll<HTMLElement>("[data-scene-id]") || [])]
      .find(node => node.dataset.sceneId === scene.source.scene_id)?.scrollIntoView({ behavior: "instant", block: "center" }))
  }
  function scrollScenes() {
    if (view !== "explorer" || !preferences.scrollSync || performance.now() < scrollBlockedUntil.current || scrollTick.current !== null) return
    scrollTick.current = requestAnimationFrame(() => {
      scrollTick.current = null
      const container = list.current
      if (!container || performance.now() < scrollBlockedUntil.current) return
      const rect = container.getBoundingClientRect()
      const rows = [...container.querySelectorAll<HTMLElement>("[data-scene-id]")].map(node => {
        const bounds = node.getBoundingClientRect()
        return { id: node.dataset.sceneId!, top: bounds.top, bottom: bounds.bottom }
      })
      const id = nearestVisibleScene(rows, rect.top, rect.bottom)
      if (id && id !== currentId.current) { const target = scenes.find(item => item.source.scene_id === id); if (target) selectScene(target) }
    })
  }
  useEffect(() => () => { if (scrollTick.current !== null) cancelAnimationFrame(scrollTick.current) }, [])
  useEffect(() => {
    if (scrollTick.current !== null) cancelAnimationFrame(scrollTick.current)
    scrollTick.current = null
  }, [preferences.scrollSync, query, character, scope, status, videoId, view])
  useEffect(() => { scrollBlockedUntil.current = performance.now() + 300 }, [query, character, scope, status])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "/" && !event.ctrlKey && !event.metaKey && !(event.target as HTMLElement).closest("input, textarea, [contenteditable]")) {
        event.preventDefault(); setView("explorer"); requestAnimationFrame(() => search.current?.focus())
      }
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const respectMotion = () => { if (motion.matches) preference("autoplay", false) }
    motion.addEventListener("change", respectMotion)
    document.addEventListener("keydown", keyboard)
    return () => { document.removeEventListener("keydown", keyboard); motion.removeEventListener("change", respectMotion) }
  }, [preference])

  const faceSelected = (face: Face) => { setCharacter(face.character_id || "unknown"); setScope("all") }
  const filteredCount = Boolean(query || character || scope !== "all" || status !== "all")
  const options = <DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="View preferences"><Settings2 /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-64"><DropdownMenuLabel>Workspace preferences</DropdownMenuLabel>
      <DropdownMenuCheckboxItem checked={preferences.boxes} onCheckedChange={value => preference("boxes", value)}>Face boxes on saved frames</DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={preferences.autoplay} onCheckedChange={value => preference("autoplay", value)}>Autoplay selected scenes</DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={preferences.scrollSync} onCheckedChange={value => preference("scrollSync", value)}>Preview scenes while scrolling</DropdownMenuCheckboxItem>
      <DropdownMenuCheckboxItem checked={preferences.compact} onCheckedChange={value => preference("compact", value)}>Compact scene list</DropdownMenuCheckboxItem>
      <DropdownMenuSeparator /><DropdownMenuLabel>Analysis status</DropdownMenuLabel><DropdownMenuRadioGroup value={status} onValueChange={setStatus}>
        {["all", "completed", "failed", "refused", "pending"].map(value => <DropdownMenuRadioItem value={value} key={value}>{value === "all" ? "Any status" : value[0].toUpperCase() + value.slice(1)}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup></DropdownMenuContent></DropdownMenu>

  function filterCharacter(id: string) {
    setCharacter(id); setScope("all"); setView("explorer")
    if (!id) return
    const first = scenes.find(item => id === "unknown" ? hasUnknown(item) : characterIds(item).includes(id))
    if (first) selectScene(first)
  }
  function openScene(item: Scene) {
    resetFilters(); selectScene(item); setView("explorer")
    scrollBlockedUntil.current = performance.now() + 700
    requestAnimationFrame(() => [...(list.current?.querySelectorAll<HTMLElement>("[data-scene-id]") || [])]
      .find(node => node.dataset.sceneId === item.source.scene_id)?.scrollIntoView({ behavior: "instant", block: "center" }))
  }
  const actions = <>
    <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label="Reload saved analysis" disabled={loading} onClick={() => { setLoading(true); setRefresh(value => value + 1) }}><RefreshCw className={loading ? "animate-spin" : ""} /></Button></TooltipTrigger><TooltipContent>Reload saved analysis</TooltipContent></Tooltip>
    <Tooltip><TooltipTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Switch to ${preferences.theme === "dark" ? "light" : "dark"} theme`} onClick={() => preference("theme", preferences.theme === "dark" ? "light" : "dark")}>{preferences.theme === "dark" ? <Sun /> : <Moon />}</Button></TooltipTrigger><TooltipContent>Toggle theme</TooltipContent></Tooltip>
    {options}
  </>
  return <TooltipProvider><SidebarProvider defaultOpen style={{ "--sidebar-width": "calc(var(--spacing) * 72)", "--header-height": "calc(var(--spacing) * 12)" } as CSSProperties} className="h-dvh min-h-0 overflow-hidden">
    <AppSidebar videos={videos} videoId={videoId} view={view} character={character} counts={characterCounts} references={references}
      total={scenes.length} unknown={scenes.filter(hasUnknown).length} onVideo={setVideoId} onView={setView} onCharacter={filterCharacter} />
    <SidebarInset className="h-dvh min-h-0 overflow-hidden md:h-[calc(100dvh-1rem)] [@media(max-height:650px)]:overflow-y-auto">
      <SiteHeader view={view} actions={actions} />
      <div className="@container/main flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-4 px-4 pt-4 pb-3 lg:px-6 @4xl/main:pt-5 @4xl/main:pb-4">
          <div className="min-w-0 space-y-1"><p className="hidden text-xs text-muted-foreground @4xl/main:block">{view === "overview" ? "Analysis overview" : "Scene explorer"}</p>
            <h1 className="truncate text-xl font-semibold tracking-tight md:text-2xl">{video?.title.replace(/\.[^.]+$/, "").replaceAll("_", " ") || "Video workspace"}</h1>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground"><span>{scenes.length} scenes</span><span aria-hidden="true">?</span><span>{formatTime(scenes.at(-1)?.source.scene_end_time || 0)}</span><span aria-hidden="true">?</span><span>{characterCounts.length} characters</span>
              {snapshot?.summary && <Badge variant="outline" className="ml-1 hidden font-normal sm:inline-flex">{snapshot.summary.completed || 0} completed</Badge>}</div>
          </div>
          {scene && view === "explorer" && <Sheet><SheetTrigger asChild><Button variant="outline" size="sm" className="shrink-0 @4xl/main:hidden">Scene details</Button></SheetTrigger><SheetContent className="gap-0 sm:max-w-lg"><SheetHeader><SheetTitle>{sceneName(scene)}</SheetTitle><SheetDescription>Saved observations and dialogue</SheetDescription></SheetHeader><div className="min-h-0 flex-1 p-4 pt-0"><SceneEvidence scene={scene} /></div></SheetContent></Sheet>}
        </div>
        {error && <Alert variant="destructive" className="mx-4 mb-4 w-auto shrink-0 lg:mx-6"><AlertCircle /><AlertTitle>Could not load analysis</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
        <div hidden={view !== "explorer"} className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-4 px-4 pb-4 lg:px-6 lg:pb-6 @4xl/main:grid-cols-[minmax(0,1.35fr)_minmax(320px,1fr)] @4xl/main:grid-rows-1 [@media(max-height:650px)]:min-h-[650px]">
          <section className="flex min-h-0 min-w-0 flex-col gap-4" aria-label="Selected scene">
            {loading ? <><Skeleton className="h-[28dvh] rounded-xl @4xl/main:h-[34dvh]" /><Skeleton className="hidden flex-1 rounded-xl @4xl/main:block" /></> : video && scene ? <>
              <VideoPlayer key={videoId} video={video} scenes={scenes} scene={scene} mode={view === "explorer" ? mode : "inactive"} boxes={preferences.boxes} autoplay={preferences.autoplay}
                seekRequest={seekRequest} onMode={setMode} onBoxes={value => preference("boxes", value)} onTime={updateTime} onSelect={selectScene} onFace={faceSelected} />
              <div className="hidden min-h-0 flex-1 @4xl/main:block"><SceneEvidence scene={scene} /></div>
            </> : <Card><Empty><EmptyHeader><EmptyMedia variant="icon"><Film /></EmptyMedia><EmptyTitle>No scenes to display</EmptyTitle><EmptyDescription>Choose a saved video from the library.</EmptyDescription></EmptyHeader></Empty></Card>}
          </section>
          <SceneBrowser scenes={filtered} total={scenes.length} videoId={videoId} activeId={scene?.source.scene_id || ""} loading={loading}
            query={query} character={character} scope={scope} filtered={filteredCount} counts={[["all", "All", matching.length], ["dialogue", "Dialogue", matching.filter(item => inScope(item, "dialogue")).length], ["people", "People", matching.filter(item => inScope(item, "people")).length], ["unknown", "Unidentified", matching.filter(hasUnknown).length]]}
            boxes={preferences.boxes} compact={preferences.compact} scrollSync={preferences.scrollSync} list={list} search={search}
            onQuery={setQuery} onScope={setScope} onCharacter={setCharacter} onScrollSync={value => preference("scrollSync", value)} onScroll={scrollScenes}
            onGesture={() => { scrollBlockedUntil.current = 0 }} onSelect={selectScene} onShowCurrent={showCurrent} onReset={resetFilters} />
        </div>
        {view === "overview" && <ScrollArea className="min-h-0 flex-1"><div className="space-y-6 px-4 pb-6 lg:px-6">
          {loading ? <Skeleton className="h-80 rounded-xl" /> : <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}><AnalysisOverview scenes={scenes} videoId={videoId} references={references} onSelect={openScene} onCharacter={id => { resetFilters(); filterCharacter(id) }} /></Suspense>}
          <p className="text-xs leading-relaxed text-muted-foreground">Statistics describe the current saved snapshot. Face detections belong to still frames; expression and emotion labels are model interpretations.</p>
        </div></ScrollArea>}
      </div>
    </SidebarInset>
  </SidebarProvider></TooltipProvider>
}
