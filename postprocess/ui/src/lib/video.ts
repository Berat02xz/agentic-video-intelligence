/** Saved pipeline data and media geometry, independent of React and the browser. */
export interface Face {
  face_id: string
  character_id: string | null
  bbox: [number, number, number, number]
  match_status?: string
  similarity?: number | null
  quality_reason?: string
}

export interface Person {
  face_id: string | null
  character_id: string | null
  appearance: string
  facial_expression: string | null
  apparent_emotion: string | null
  actions: string[]
}

export interface ScenePerson {
  key: string
  characterId: string | null
  face?: Face
  observation?: Person
}

/** Merge detections and descriptions without showing one identity twice. */
export function scenePeople(scene: Scene): ScenePerson[] {
  const people: ScenePerson[] = []
  for (const face of scene.source.faces) {
    const key = face.character_id || face.face_id
    if (!people.some(person => person.key === key)) people.push({ key, characterId: face.character_id, face })
  }
  for (const [index, observation] of (scene.analysis?.characters || []).entries()) {
    const existing = people.find(person => (observation.character_id && person.characterId === observation.character_id)
      || (observation.face_id && person.face?.face_id === observation.face_id))
    if (existing) existing.observation = observation
    else people.push({ key: observation.character_id || observation.face_id || `person_${index}`, characterId: observation.character_id, observation })
  }
  return people
}

export interface Dialogue {
  segment_id: string
  start_time: number
  end_time: number
  text: string
}

export interface Scene {
  status: string
  error?: string
  source: {
    scene_id: string
    scene_start_time: number
    scene_end_time: number
    frame_timestamp: number
    frame_path: string
    faces: Face[]
    dialogue_context: Dialogue[]
  }
  image?: { path: string; width: number; height: number }
  analysis?: {
    visual_summary: string
    setting: string | null
    characters: Person[]
    subjects: string[]
    objects: string[]
    visible_actions: string[]
    visible_text: string[]
    dialogue_summary: string | null
    limitations: string[]
  }
}

export interface Video {
  video_id: string
  title: string
  source_path: string | null
  has_characters: boolean
  has_analysis?: boolean
  has_scenes?: boolean
  scene_count?: number
  project_name?: string | null
  accent_theme?: AccentTheme | null
  processing?: ProcessingStatus | null
}

export interface FacePreview { character_id: string; reference_path: string }

export interface ApiRequestStats {
  requests_sent: number | null; responses_received: number | null; estimated_cost_usd: number | null
}

export interface ProcessingStatus extends Partial<ApiRequestStats> {
  status: "not_started" | "waiting" | "queued" | "running" | "completed" | "partial" | "failed" | "interrupted"
  phase: string; label: string; message?: string; progress: number | null
  error_code?: "api_key_expired" | "api_key_rejected" | "api_key_missing"
  done?: number | null; total?: number | null; completed_phases?: string[]; updated_at?: string
  connection_lost?: boolean
  stage?: string | null; next_stage?: string | null; action_label?: string | null
  scene_count?: number; transcript_count?: number
  character_count?: number; face_previews?: FacePreview[]
}

/** Older servers can save an upload without ever creating a processing job. */
export function projectProcessing(video?: Video): ProcessingStatus | undefined {
  return video?.processing ?? (video?.has_analysis === false ? {
    status: "not_started", phase: "queued", label: "Ready to process", progress: null,
    next_stage: "scenes", action_label: "Detect scenes",
    message: "This video is saved. Start processing to prepare scenes, characters, voice, and context.",
  } : undefined)
}

export function processingAction(status?: ProcessingStatus): { stage: string; label: string } | null {
  if (!status || !["not_started", "waiting", "failed", "interrupted", "partial"].includes(status.status)) return null
  const labels: Record<string, string> = { scenes: "Detect scenes", transcription: "Transcribe audio", faces: "Build face bank", analysis: "Send to API" }
  const stage = status.next_stage || status.stage || status.phase
  return labels[stage] ? { stage, label: status.action_label || labels[stage] } : null
}

export interface AccentTheme { color: string; sample_count: number; source_key: string }

export interface Snapshot {
  frames: Scene[]
  updated_at?: string
  summary?: { completed?: number; failed?: number; known_estimated_cost_usd?: number }
}

export interface Registry {
  characters: { character_id: string; reference_path: string }[]
}

export function mediaUrl(videoId: string, path: string | null | undefined): string | undefined {
  if (!path || /[:\\]/.test(path)) return undefined
  const parts = path.split("/")
  if (parts.some(part => !part || part === "." || part === "..")) return undefined
  return `/data/${encodeURIComponent(videoId)}/${parts.map(encodeURIComponent).join("/")}`
}

/** Fixed-size display copies; originals remain available for inspection and analysis. */
export function previewUrl(videoId: string, path: string | null | undefined, kind: "scene-128" | "scene-256" | "avatar-112" | "crop-112", bbox?: Face["bbox"]) {
  if (!path || !mediaUrl(videoId, path)) return undefined
  const prefix = ["analysis/optimized_frames/", "frames/", "faces/"].find(prefix => path.startsWith(prefix))
  if (!prefix || !path.endsWith(".jpg") || path.includes("/.preview/")) return undefined
  if (kind === "crop-112" && (!bbox || bbox.length !== 4 || bbox.some(value => !Number.isFinite(value) || value < 0 || value > 999999) || bbox[2] < 1 || bbox[3] < 1)) return undefined
  const crop = kind === "crop-112" ? `${bbox!.map(value => Math.round(value)).join("-")}/` : ""
  return mediaUrl(videoId, `${prefix}.preview/v1/${kind}/${crop}${path.slice(prefix.length)}`)
}

export function prepareScenes(snapshot: Snapshot): Scene[] {
  if (!Array.isArray(snapshot.frames)) throw new Error("The saved analysis has no scenes.")
  const ids = new Set<string>()
  for (const scene of snapshot.frames) {
    const source = scene?.source
    if (!source || typeof source.scene_id !== "string" || ids.has(source.scene_id)
      || !Number.isFinite(source.scene_start_time) || !Number.isFinite(source.scene_end_time)
      || source.scene_start_time < 0 || source.scene_end_time <= source.scene_start_time) {
      throw new Error("Saved scenes contain missing, duplicate, or invalid timing information.")
    }
    ids.add(source.scene_id)
    source.faces ??= []
    source.dialogue_context ??= []
  }
  return [...snapshot.frames].sort((a, b) => a.source.scene_start_time - b.source.scene_start_time)
}

export function sceneAtTime(scenes: Scene[], time: number): Scene | undefined {
  if (!scenes.length || !Number.isFinite(time)) return undefined
  let low = 0, high = scenes.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (scenes[middle].source.scene_start_time <= time) low = middle
    else high = middle - 1
  }
  return scenes[low]
}

export function sceneName(scene: Scene) {
  const number = scene.source.scene_id.match(/\d+$/)?.[0] || "1"
  return `Scene ${Number(number).toString().padStart(2, "0")}`
}

export function characterIds(scene: Scene) {
  return [...new Set([...scene.source.faces, ...(scene.analysis?.characters || [])]
    .map(face => face.character_id).filter((id): id is string => Boolean(id)))].sort()
}

export function hasUnknown(scene: Scene) {
  return [...scene.source.faces, ...(scene.analysis?.characters || [])].some(face => !face.character_id)
}

export function formatTime(value: number, precise = false, showHours = false) {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0
  const scale = precise ? 100 : 1
  const rounded = Math.round(safe * scale) / scale
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor(rounded / 60) % 60
  const seconds = (rounded % 60).toFixed(precise ? 2 : 0).padStart(precise ? 5 : 2, "0")
  return `${hours || showHours ? `${hours.toString().padStart(2, "0")}:` : ""}${minutes.toString().padStart(2, "0")}:${seconds}`
}

/** Map original-frame pixel boxes into an object-fit:contain image, including its bars. */
export function faceRectangle(bbox: Face["bbox"], imageWidth: number, imageHeight: number,
  containerWidth: number, containerHeight: number, fit: "contain" | "cover" = "contain", zoom = 1) {
  if (!bbox || bbox.length !== 4 || ![...bbox, imageWidth, imageHeight, containerWidth, containerHeight, zoom].every(Number.isFinite)
    || Math.min(imageWidth, imageHeight, containerWidth, containerHeight, bbox[2], bbox[3], zoom) <= 0) return null
  const x = Math.max(0, bbox[0]), y = Math.max(0, bbox[1])
  const right = Math.min(imageWidth, bbox[0] + bbox[2]), bottom = Math.min(imageHeight, bbox[1] + bbox[3])
  if (right <= x || bottom <= y) return null
  const scale = (fit === "cover" ? Math.max : Math.min)(containerWidth / imageWidth, containerHeight / imageHeight) * zoom
  const rect = { left: (containerWidth - imageWidth * scale) / 2 + x * scale,
    top: (containerHeight - imageHeight * scale) / 2 + y * scale,
    width: (right - x) * scale, height: (bottom - y) * scale }
  if (rect.left + rect.width <= 0 || rect.top + rect.height <= 0 || rect.left >= containerWidth || rect.top >= containerHeight) return null
  return rect
}

/** Choose the visible row nearest the reading position when the scene list scrolls. */
export function nearestVisibleScene(rows: { id: string; top: number; bottom: number }[], top: number, bottom: number) {
  const target = top + (bottom - top) * .35
  return rows.filter(row => row.bottom > top && row.top < bottom)
    .sort((a, b) => Math.abs((a.top + a.bottom) / 2 - target) - Math.abs((b.top + b.bottom) / 2 - target))[0]?.id
}

export async function readJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal })
  if (!response.ok) throw new Error(`Could not read saved data (HTTP ${response.status}).`)
  return response.json()
}

export function sceneFields(scene: Scene): { label: string; text: string }[] {
  const a = scene.analysis
  return [
    ...scene.source.dialogue_context.map(item => ({ label: "Dialogue", text: item.text })),
    { label: "Scene", text: scene.source.scene_id },
    { label: "Summary", text: a?.visual_summary || "" },
    { label: "Setting", text: a?.setting || "" },
    ...characterIds(scene).map(text => ({ label: "Character", text })),
    ...([['Objects', a?.objects], ['Actions', a?.visible_actions], ['Visible text', a?.visible_text], ['Limitations', a?.limitations], ['Subjects', a?.subjects]] as const)
      .flatMap(([label, values]) => (values || []).map(text => ({ label, text }))),
    ...(a?.characters || []).flatMap(person => [person.appearance, person.facial_expression, person.apparent_emotion, ...(person.actions || [])]
      .filter((value): value is string => Boolean(value)).map(text => ({ label: "People", text }))),
  ]
}

export function sceneMatch(scene: Scene, query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return null
  const field = sceneFields(scene).find(item => item.text.toLowerCase().includes(needle))
  if (!field) return null
  const index = field.text.toLowerCase().indexOf(needle)
  const start = Math.max(0, index - 10), end = Math.min(field.text.length, index + needle.length + 55)
  return { label: field.label, text: `${start ? "..." : ""}${field.text.slice(start, end)}${end < field.text.length ? "..." : ""}` }
}
