import { afterEach, describe, expect, it, vi } from "vitest"
import { uploadVideoFile } from "./upload-video"

afterEach(() => vi.unstubAllGlobals())
function request() {
  const xhr = { open: vi.fn(), setRequestHeader: vi.fn(), send: vi.fn(), upload: { onprogress: null as unknown },
    onload: null as unknown, onerror: null as unknown, onabort: null as unknown, status: 201, responseText: '{"video":{"video_id":"new"}}' }
  vi.stubGlobal("XMLHttpRequest", vi.fn(function () { return xhr }))
  return xhr
}
describe("upload transport", () => {
  it("reports transferred bytes and sends the original file", async () => {
    const xhr = request(), progress = vi.fn(), file = new File(["video"], "My film.mp4")
    const promise = uploadVideoFile(file, progress)
    ;(xhr.upload.onprogress as Function)({ loaded: 40, total: 100, lengthComputable: true })
    expect(progress).toHaveBeenCalledWith({ loaded: 40, total: 100, progress: .4 })
    expect(xhr.send).toHaveBeenCalledWith(file)
    expect(xhr.setRequestHeader).toHaveBeenCalledWith("X-Filename", "My%20film.mp4")
    ;(xhr.onload as Function)()
    await expect(promise).resolves.toMatchObject({ video_id: "new" })
  })
  it("rejects a dropped connection without treating it as a completed upload", async () => {
    const xhr = request(), promise = uploadVideoFile(new File(["video"], "Film.mp4"), vi.fn())
    ;(xhr.onerror as Function)()
    await expect(promise).rejects.toThrow("Upload connection lost")
  })
})
