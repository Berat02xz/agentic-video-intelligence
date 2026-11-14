import type { Video } from "./video"

export interface UploadProgress { loaded: number; total: number; progress: number | null }

/** Raw video upload with actual transferred-byte progress. */
export function uploadVideoFile(file: File, onProgress: (progress: UploadProgress) => void): Promise<Video> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open("POST", "/api/videos")
    request.setRequestHeader("Content-Type", "application/octet-stream")
    request.setRequestHeader("X-Filename", encodeURIComponent(file.name))
    request.upload.onprogress = event => onProgress({ loaded: event.loaded, total: event.lengthComputable ? event.total : file.size,
      progress: event.lengthComputable && event.total > 0 ? Math.min(1, event.loaded / event.total) : null })
    request.onload = () => {
      let data: { video?: Video; error?: string }
      try { data = JSON.parse(request.responseText) } catch { reject(new Error("The server returned an unreadable upload response.")); return }
      if (request.status >= 200 && request.status < 300 && data.video?.video_id) resolve(data.video)
      else reject(new Error(data.error || `Could not upload video (HTTP ${request.status}).`))
    }
    request.onerror = () => reject(new Error("Upload connection lost. Please try again."))
    request.onabort = () => reject(new Error("Upload cancelled."))
    request.send(file)
  })
}
