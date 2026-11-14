import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SiteHeader } from "./site-header"
import type { ProcessingStatus, Video } from "@/lib/video"

const status: ProcessingStatus = { status: "running", phase: "transcription", label: "Transcribing speech", done: 30, total: 120, progress: .25 }
const video: Video = { video_id: "test", title: "Film.mp4", has_characters: false, source_path: "source.mp4", processing: status }
afterEach(() => { cleanup(); vi.useRealTimers() })
function props() { return { videos: [video], videoId: "test", onVideo: vi.fn(), onUpload: vi.fn(), onRename: vi.fn(), onResume: vi.fn().mockResolvedValue(undefined) } }

describe("live project bar", () => {
  it("shows real voice and analysis progress, then returns to the project title after completion", () => {
    vi.useFakeTimers()
    const initial = props()
    const view = render(<SiteHeader {...initial} />)
    expect(screen.getByText("Transcribing speech")).toBeTruthy()
    expect(screen.getByText("30 / 120s")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25")
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    expect(screen.queryByText("Voice")).toBeNull()
    expect(screen.getByRole("button", { name: "Open Film" })).toBeTruthy()
    view.rerender(<SiteHeader {...initial} videos={[{ ...video, processing: { ...status, phase: "analysis", label: "Analyzing scenes", done: 9, total: 20, progress: .45 } }]} />)
    expect(screen.getByText("9 / 20")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("45")
    view.rerender(<SiteHeader {...initial} videos={[{ ...video, processing: { ...status, status: "completed", phase: "ready", label: "Ready", progress: 1 } }]} />)
    expect(screen.getByText("Ready")).toBeTruthy()
    act(() => vi.advanceTimersByTime(4500))
    expect(within(screen.getByRole("button", { name: "Select project" })).getByText("Film")).toBeTruthy()
    expect(screen.queryByRole("progressbar")).toBeNull()
  })
  it("leaves unmeasured steps indeterminate and exposes an explicit resume after failure", async () => {
    const initial = props()
    const view = render(<SiteHeader {...initial} videos={[{ ...video, processing: { ...status, phase: "scenes", label: "Finding scenes", progress: null } }]} />)
    expect(screen.getByRole("progressbar").hasAttribute("aria-valuenow")).toBe(false)
    view.rerender(<SiteHeader {...initial} videos={[{ ...video, processing: { ...status, status: "failed", message: "Speech recognition could not finish." } }]} />)
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    expect(screen.getByRole("button", { name: "Resume processing" }).getAttribute("title")).toBe("Speech recognition could not finish.")
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resume processing" })))
    expect(initial.onResume).toHaveBeenCalledWith("test")
  })
  it("places Start processing beside the project title and replaces the title with progress only after starting", async () => {
    const initial = props()
    let finish!: () => void
    initial.onResume.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
    const pending = { ...video, processing: null, has_analysis: false }
    const view = render(<SiteHeader {...initial} videos={[pending]} />)
    expect(screen.queryByRole("progressbar")).toBeNull()
    expect(screen.getByRole("button", { name: "Select project" }).textContent).toContain("Film")
    fireEvent.click(screen.getByRole("button", { name: "Select project" }))
    const start = screen.getByRole("button", { name: "Start processing" })
    expect(start.closest(".project-menu-row")?.querySelector(".project-menu-title")?.textContent).toBe("Film")
    expect(screen.queryByText("Ready to process")).toBeNull()
    expect(document.querySelector(".project-progress-details, .project-step-list")).toBeNull()
    fireEvent.click(start)
    expect(screen.getByText("Starting processing…")).toBeTruthy()
    fireEvent.click(start)
    expect(initial.onResume).toHaveBeenCalledTimes(1)
    await act(async () => { view.rerender(<SiteHeader {...initial} />); finish() })
    expect(screen.getByText("Transcribing speech")).toBeTruthy()
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("25")
    expect(screen.getByRole("button", { name: "Select project" }).getAttribute("aria-expanded")).toBe("false")
  })
  it("fills the same pill with transferred-byte progress during upload", async () => {
    let finish!: () => void
    let report!: (progress: { loaded: number; total: number; progress: number }) => void
    const initial = props()
    initial.onUpload.mockImplementation((_file, onProgress) => { report = onProgress; return new Promise<void>(resolve => { finish = resolve }) })
    render(<SiteHeader {...initial} videos={[{ ...video, processing: null }]} />)
    fireEvent.change(screen.getByLabelText("Choose video file"), { target: { files: [new File(["video"], "New.mp4", { type: "video/mp4" })] } })
    act(() => report({ loaded: 25, total: 100, progress: .25 }))
    expect(screen.getByText("Uploading video")).toBeTruthy()
    expect(screen.getByText("25%")).toBeTruthy()
    expect(screen.getByRole("progressbar").closest(".project-pill")).toBeTruthy()
    await act(async () => finish())
  })
})
