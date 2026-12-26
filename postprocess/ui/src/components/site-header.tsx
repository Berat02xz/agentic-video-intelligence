import { memo, useEffect, useId, useRef, useState } from "react"
import { Check, ChevronUp, LoaderCircle, Pencil, Plus, Trash2, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { WorkspaceSearch, type WorkspaceSearchProps, type WorkspaceActivity } from "@/components/workspace-search"
import type { UploadProgress } from "@/lib/upload-video"
import { processingAction, projectProcessing, type ProcessingStatus, type Video } from "@/lib/video"

interface Props {
  videos: Video[]; videoId: string; onVideo: (id: string) => void
  onUpload: (file: File, onProgress: (progress: UploadProgress) => void) => Promise<void>; onRename: (id: string, name: string) => Promise<void>
  onResume: (id: string, stage: string) => Promise<void>
  onDelete: (id: string) => Promise<void>
  loading?: boolean; preview?: ProcessingStatus | null; reducedMotion?: boolean
  search: WorkspaceSearchProps; onActivityChange?: (running: boolean) => void
}
export function projectTitle(video?: Video) {
  return video?.project_name || video?.title.replace(/\.[^.]+$/, "").replaceAll("_", " ") || "Untitled project"
}

export const SiteHeader = memo(function SiteHeader({ videos, videoId, onVideo, onUpload, onRename, onDelete, onResume, loading = false, preview, reducedMotion = false, search, onActivityChange }: Props) {
  const video = videos.find(item => item.video_id === videoId)
  const fileInput = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [progress, setProgress] = useState("")
  const [transfer, setTransfer] = useState<UploadProgress | null>(null)
  const [dismissed, setDismissed] = useState("")
  const [resuming, setResuming] = useState("")
  const liveJob = projectProcessing(video)
  const job = preview === undefined ? liveJob : preview || undefined
  const starting = Boolean(resuming && resuming === videoId)
  const statusKey = `${videoId}:${job?.status}:${job?.phase}:${job?.updated_at || ""}:${preview !== undefined}`
  const showJob = Boolean(job && dismissed !== statusKey && (preview !== undefined || ["queued", "running", "failed", "interrupted", "partial"].includes(job.status)))
  const showProgress = Boolean(loading || transfer || starting || showJob)
  const running = Boolean(loading || transfer || starting || (showJob && job && ["queued", "running"].includes(job.status)))
  const failureLabel = job?.error_code === "api_key_expired" ? "API key expired" : job?.error_code === "api_key_rejected" ? "API key rejected" : job?.error_code === "api_key_missing" ? "API key needed" : "Processing paused"
  const statusLabel = transfer ? "Uploading video" : starting ? "Starting processing…" : job?.connection_lost ? "Reconnecting…" : job?.status === "failed" ? failureLabel : job?.status === "interrupted" ? "Resume processing" : job?.status === "partial" ? "Context needs attention" : job?.label || ""
  const fraction = transfer ? transfer.progress : job?.progress ?? null
  const detail = transfer ? transfer.progress == null ? "" : `${Math.round(transfer.progress * 100)}%`
    : ["waiting", "completed"].includes(job?.status || "") ? ""
    : job?.phase === "upload" && job.progress != null ? `${Math.round(job.progress * 100)}%`
    : job?.phase === "scenes" && job.progress != null ? `${(job.progress * 100).toFixed(1)}%`
    : job?.phase === "transcription" && job.total ? `${Math.round((job.progress || 0) * 100)}%`
    : job?.total && job.phase !== "ready" ? `${Math.round(job.done || 0)} / ${Math.round(job.total)}` : ""
  const count = job?.phase === "transcription" && job.transcript_count != null ? `${job.transcript_count} transcripts`
    : job && ["scenes", "frames"].includes(job.phase) && job.scene_count != null ? `${job.scene_count} scenes` : ""
  const api = !loading && !transfer && job && (job.phase === "analysis" || job.stage === "analysis") ? {
    requests_sent: job.requests_sent ?? null, responses_received: job.responses_received ?? null,
    estimated_cost_usd: job.estimated_cost_usd ?? null,
  } : undefined
  const blocksPlayback = Boolean(transfer || starting || (showJob && job && ["queued", "running"].includes(job.status)))
  useEffect(() => { onActivityChange?.(blocksPlayback); return () => onActivityChange?.(false) }, [blocksPlayback, onActivityChange])
  function closePicker() { setOpen(false); setEditing(false) }
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => { if (event.target instanceof Node && !picker.current?.contains(event.target)) closePicker() }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); closePicker(); trigger.current?.focus() }
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("focusin", outside)
    document.addEventListener("keydown", keyboard)
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside); document.removeEventListener("keydown", keyboard) }
  }, [open])
  async function upload(file?: File) {
    if (!file) return
    setError(""); setBusy(true); setTransfer({ loaded: 0, total: file.size, progress: 0 }); setProgress(`Uploading ${file.name}…`)
    try { await onUpload(file, setTransfer); setProgress("Video added to your projects") }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not upload video."); setProgress("") }
    finally { setBusy(false); setTransfer(null); if (fileInput.current) fileInput.current.value = "" }
  }
  async function resume(id: string, stage: string) {
    if (resuming) return
    setResuming(id); setError(""); setEditing(false)
    if (id !== videoId) onVideo(id)
    try { await onResume(id, stage); closePicker(); trigger.current?.focus() }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not resume processing.") }
    finally { setResuming("") }
  }
  async function saveName() {
    if (!video || !name.trim() || busy) return
    setError(""); setBusy(true)
    try { await onRename(video.video_id, name.trim()); setEditing(false) }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not rename project.") }
    finally { setBusy(false) }
  }
  async function deleteProject(item: Video) {
    if (busy || !window.confirm(`Permanently delete “${projectTitle(item)}” and its saved project files, including the stored video copy?`)) return
    setError(""); setBusy(true)
    try { await onDelete(item.video_id); closePicker() }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete project.") }
    finally { setBusy(false); requestAnimationFrame(() => trigger.current?.focus()) }
  }
  const activity: WorkspaceActivity | null = showProgress ? {
    videoId, faces: job?.face_previews, characterCount: job?.character_count,
    phase: loading ? "queued" : transfer ? "upload" : starting ? "queued" : job?.phase || "queued",
    label: loading ? "Opening project…" : statusLabel,
    count: loading || transfer || starting || !running ? "" : count, detail: loading || starting || !running || api ? "" : detail,
    progress: loading || starting ? null : fraction, running,
    complete: ["completed", "waiting"].includes(job?.status || "") && !loading && !transfer && !starting,
    preview: preview !== undefined, onDismiss: () => setDismissed(statusKey),
    message: job?.status === "failed" ? job.message : undefined,
    api,
    done: job?.done ?? undefined, sceneCount: job?.scene_count,
  } : null
  const projectPicker = <div className="project-picker" ref={picker}>
      <div className="project-pill" data-open={open}>
            <Button ref={trigger} variant="ghost" className="project-select" aria-label="Select project" aria-expanded={open} aria-controls={menuId} disabled={busy}
              onClick={() => { if (open) closePicker(); else setOpen(true) }} onKeyDown={event => {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setOpen(true); requestAnimationFrame(() => picker.current?.querySelector<HTMLButtonElement>(".project-menu-title")?.focus()) }
              }}>
              <span className="project-title" title={video ? projectTitle(video) : undefined}>{video ? projectTitle(video) : "Projects"}</span><ChevronUp className="project-chevron" />
            </Button>
          <div className="project-expansion" aria-hidden={!open} inert={!open}>
          <div id={menuId} aria-label="Projects" role="region" className="project-menu" data-project-menu data-open={open}><div className="project-menu-scroll">
            {videos.map(item => {
              const itemJob = projectProcessing(item)
              const action = processingAction(itemJob)
              return <div key={item.video_id} className="project-menu-row" data-current={item.video_id === videoId}>
              {editing && item.video_id === videoId ? <form className="project-rename" onSubmit={event => { event.preventDefault(); void saveName() }}>
                <input autoFocus aria-label="Project name" value={name} maxLength={100} disabled={busy} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false) } }} />
                <Button variant="ghost" size="icon-sm" className="project-icon" aria-label="Save project name" title="Save project name" type="submit" disabled={busy || !name.trim()}>{busy ? <LoaderCircle className="animate-spin" /> : <Check />}</Button>
                <Button variant="ghost" size="icon-sm" className="project-icon" aria-label="Cancel rename" title="Cancel rename" type="button" disabled={busy} onClick={() => setEditing(false)}><X /></Button>
              </form> : <>
                <button className="project-menu-title" aria-label={`Open ${projectTitle(item)}`} aria-current={item.video_id === videoId ? "true" : undefined} onClick={() => { onVideo(item.video_id); setError(""); setProgress(""); closePicker(); trigger.current?.focus() }}>{projectTitle(item)}</button>
                {action && <button className="project-menu-process" disabled={preview !== undefined || loading || Boolean(resuming) || busy} title={itemJob?.message} onClick={() => { void resume(item.video_id, action.stage) }}>
                  {resuming === item.video_id ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
                  {resuming === item.video_id ? "Starting…" : action.label}
                </button>}
                {item.video_id === videoId && <Button variant="ghost" size="icon-sm" className="project-icon" aria-label="Rename project" title="Rename project" disabled={busy} onClick={() => { setName(projectTitle(video)); setEditing(true); setError("") }}><Pencil /></Button>}
                <Button variant="ghost" size="icon-sm" className="project-icon project-delete" aria-label={`Delete ${projectTitle(item)}`} title="Delete project" disabled={busy || loading || Boolean(resuming) || ["queued", "running"].includes(itemJob?.status || "")} onClick={() => { void deleteProject(item) }}><Trash2 /></Button>
              </>}
            </div>})}
            <Button className="project-add" variant="ghost" aria-label="Upload video" disabled={busy} onClick={() => { closePicker(); fileInput.current?.click() }}>{busy ? <LoaderCircle className="animate-spin" /> : <Plus />}Add a project</Button>
          </div></div></div>
      </div>
      <input ref={fileInput} type="file" accept="video/*,.mkv,.avi,.m4v,.ogv" className="sr-only" aria-label="Choose video file" tabIndex={-1} onChange={event => { void upload(event.target.files?.[0]) }} />
      {(error || (busy && !transfer)) && <div className="project-feedback" role={error ? "alert" : "status"}>{error ? <><span>{error}</span><button aria-label="Dismiss project error" onClick={() => setError("")}><X /></button></> : <><Upload /><span>{progress}</span></>}</div>}
      <span className="sr-only" role="status">{!busy && progress}</span>
    </div>
  return <WorkspaceSearch {...search} activity={activity} projectPicker={projectPicker} reducedMotion={reducedMotion} />
})
