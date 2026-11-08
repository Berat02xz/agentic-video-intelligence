import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { Video } from "@/lib/video"

export function SiteHeader({ videos, videoId, onVideo }: { videos: Video[]; videoId: string; onVideo: (id: string) => void }) {
  return <header className="floating-header">
    <div className="project-picker"><Select value={videoId} onValueChange={onVideo} disabled={!videos.length}>
      <SelectTrigger aria-label="Select video" className="project-select"><span className="project-prefix">Project:</span><SelectValue placeholder="Choose a video" /></SelectTrigger>
      <SelectContent position="popper" sideOffset={8} className="project-menu">{videos.map(video => <SelectItem value={video.video_id} key={video.video_id}>{video.title.replace(/\.[^.]+$/, "").replaceAll("_", " ")}</SelectItem>)}</SelectContent>
    </Select></div>
  </header>
}
