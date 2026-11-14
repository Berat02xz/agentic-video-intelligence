import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown, LoaderCircle, Plus, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProjectActivity, ProjectProgressTrack } from "@/components/project-progress"
import type { UploadProgress } from "@/lib/upload-video"
import { processingAction, projectProcessing, type Video } from "@/lib/video"

interface Props {
  videos: Video[]; videoId: string; onVideo: (id: string) => void
  onUpload: (file: File, onProgress: (progress: UploadProgress) => void) => Promise<void>; onRename: (id: string, name: string) => Promise<void>
  onResume: (id: string, stage: string) => Promise<void>
}
export function projectTitle(video?: Video) {
  return video?.project_name || video?.title.replace(/\.[^.]+$/, "").replaceAll("_", " ") || "Untitled project"
}

export function SiteHeader({ videos, videoId, onVideo, onUpload, onRename, onResume }: Props) {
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
  const [readyNotice, setReadyNotice] = useState("")
  const [resuming, setResuming] = useState("")
  const previousJob = useRef({ id: videoId, status: video?.processing?.status })
  const job = projectProcessing(video)
  const starting = Boolean(resuming && resuming === videoId)
  const showJob = Boolean(job && (["queued", "running", "failed", "interrupted", "partial"].includes(job.status) || readyNotice === videoId))
  const showProgress = Boolean(transfer || starting || showJob)
  const running = Boolean(transfer || starting || (showJob && job && ["queued", "running"].includes(job.status)))
  const statusLabel = transfer ? "Uploading video" : starting ? "Starting processing…" : job?.connection_lost ? "Reconnecting…" : job?.status === "failed" ? "Processing paused" : job?.status === "interrupted" ? "Resume processing" : job?.status === "partial" ? "Context needs attention" : job?.label || ""
  const fraction = transfer ? transfer.progress : job?.progress ?? null
  const detail = transfer ? transfer.progress == null ? "" : `${Math.round(transfer.progress * 100)}%`
    : job?.phase === "scenes" && job.progress != null ? `${(job.progress * 100).toFixed(1)}%`
    : job?.phase === "transcription" && job.total ? `${Math.floor(job.done || 0)} / ${Math.ceil(job.total)}s`
    : job?.total && job.phase !== "ready" ? `${Math.round(job.done || 0)} / ${Math.round(job.total)}` : ""
  useEffect(() => {
    const previous = previousJob.current
    previousJob.current = { id: videoId, status: job?.status }
    setReadyNotice("")
    if (previous.id === videoId && ["queued", "running"].includes(previous.status || "") && ["completed", "waiting"].includes(job?.status || "")) {
      setReadyNotice(videoId)
      const timer = setTimeout(() => setReadyNotice(""), 4500)
      return () => clearTimeout(timer)
    }
  }, [videoId, job?.status])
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
  return <header className="floating-header">
    <div className="project-picker" ref={picker}>
      <div className="project-pill" data-open={open} data-processing={showProgress} data-status={transfer || starting ? "running" : job?.status}>
            <Button ref={trigger} variant="ghost" className="project-select" aria-label="Select project" aria-expanded={open} aria-controls={menuId} disabled={!videos.length || busy}
              onClick={() => { if (open) closePicker(); else setOpen(true) }} onKeyDown={event => {
                if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); requestAnimationFrame(() => picker.current?.querySelector<HTMLButtonElement>(".project-menu-title")?.focus()) }
              }}>
              {showProgress ? <span className="project-progress-summary" role="status" aria-live="polite"><ProjectActivity phase={transfer ? "upload" : starting ? "queued" : job?.phase || "queued"} complete={job?.status === "completed" && !transfer && !starting} /><span className="project-progress-label" key={statusLabel}>{statusLabel}</span><span className="project-progress-count">{starting ? "" : detail}</span></span>
                : <><span className="project-prefix">Project:</span><span className="project-title">{projectTitle(video)}</span></>}
              <ChevronDown className="project-chevron" />
            </Button>
          {showProgress && <ProjectProgressTrack progress={starting ? null : fraction} active={running} />}
          <div className="project-expansion" aria-hidden={!open} inert={!open}>
          <div id={menuId} aria-label="Projects" role="region" className="project-menu" data-project-menu data-open={open}><div className="project-menu-scroll">
            {videos.map(item => {
              const itemJob = projectProcessing(item)
              const action = processingAction(itemJob)
              return <div key={item.video_id} className="project-menu-row" data-current={item.video_id === videoId}>
              {editing && item.video_id === videoId ? <form className="project-rename" onSubmit={event => { event.preventDefault(); void saveName() }}>
                <input autoFocus aria-label="Project name" value={name} maxLength={100} disabled={busy} onFocus={event => event.currentTarget.select()} onChange={event => setName(event.target.value)} onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); setEditing(false) } }} />
                <Button variant="ghost" aria-label="Save project name" type="submit" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</Button>
                <Button variant="ghost" aria-label="Cancel rename" type="button" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
              </form> : <>
                <button className="project-menu-title" aria-label={`Open ${projectTitle(item)}`} aria-current={item.video_id === videoId ? "true" : undefined} onClick={() => { onVideo(item.video_id); setError(""); setProgress(""); closePicker(); trigger.current?.focus() }}>{projectTitle(item)}</button>
                {action && <button className="project-menu-process" disabled={Boolean(resuming) || busy} title={itemJob?.message} onClick={() => { void resume(item.video_id, action.stage) }}>
                  {resuming === item.video_id ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
                  {resuming === item.video_id ? "Starting…" : action.label}
                </button>}
                {item.video_id === videoId && <button className="project-menu-edit" aria-label="Rename project" disabled={busy} onClick={() => { setName(projectTitle(video)); setEditing(true); setError("") }}>Edit</button>}
              </>}
            </div>})}
          </div></div></div>
      </div>
      <Button className="project-add" variant="ghost" size="icon" aria-label="Upload video" title="Add a video" disabled={busy} onClick={() => { closePicker(); fileInput.current?.click() }}>{busy ? <LoaderCircle className="animate-spin" /> : <Plus />}</Button>
      <input ref={fileInput} type="file" accept="video/*,.mkv,.avi,.m4v,.ogv" className="sr-only" aria-label="Choose video file" tabIndex={-1} onChange={event => { void upload(event.target.files?.[0]) }} />
      {(error || (busy && !transfer)) && <div className="project-feedback" role={error ? "alert" : "status"}>{error ? <><span>{error}</span><button aria-label="Dismiss project error" onClick={() => setError("")}><X /></button></> : <><Upload /><span>{progress}</span></>}</div>}
      <span className="sr-only" role="status">{!busy && progress}</span>
    </div>
  </header>
}
