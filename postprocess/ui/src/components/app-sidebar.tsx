/** dashboard-01 sidebar, adapted to local videos and anonymous character references. */
import { BarChart3, Clapperboard, Film, HardDrive, ScanFace, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader,
  SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"
import { mediaUrl, type Video } from "@/lib/video"

interface Props {
  videos: Video[]; videoId: string; view: string; character: string
  counts: [string, number][]; references: Map<string, string>; total: number; unknown: number
  onVideo: (id: string) => void; onView: (view: string) => void; onCharacter: (id: string) => void
}
export function AppSidebar({ videos, videoId, view, character, counts, references, total, unknown,
  onVideo, onView, onCharacter }: Props) {
  const { isMobile, setOpenMobile } = useSidebar()
  const navigate = (value: string) => { onView(value); if (isMobile) setOpenMobile(false) }
  const filter = (value: string) => { onCharacter(value); navigate("explorer") }
  return <Sidebar variant="inset" collapsible="offcanvas">
    <SidebarHeader>
      <SidebarMenu><SidebarMenuItem><SidebarMenuButton size="lg" onClick={() => navigate("explorer")}>
        <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground"><Clapperboard className="size-4" /></div>
        <div className="grid flex-1 text-left text-sm leading-tight"><span className="font-semibold">Video Context</span><span className="text-xs text-muted-foreground">Analysis workspace</span></div>
      </SidebarMenuButton></SidebarMenuItem></SidebarMenu>
      <Select value={videoId} onValueChange={onVideo} disabled={!videos.length}>
        <SelectTrigger aria-label="Select video" className="w-full"><SelectValue placeholder="Choose a video" /></SelectTrigger>
        <SelectContent>{videos.map(video => <SelectItem value={video.video_id} key={video.video_id}>{video.title}</SelectItem>)}</SelectContent>
      </Select>
    </SidebarHeader>
    <SidebarContent>
      <SidebarGroup><SidebarGroupLabel>Workspace</SidebarGroupLabel><SidebarMenu>
        <SidebarMenuItem><SidebarMenuButton isActive={view === "explorer"} onClick={() => navigate("explorer")}><Film /><span>Scene explorer</span></SidebarMenuButton></SidebarMenuItem>
        <SidebarMenuItem><SidebarMenuButton isActive={view === "overview"} onClick={() => navigate("overview")}><BarChart3 /><span>Analysis overview</span></SidebarMenuButton></SidebarMenuItem>
      </SidebarMenu></SidebarGroup>
      <SidebarGroup><SidebarGroupLabel>Characters <Badge variant="secondary" className="ml-auto text-[10px]">{counts.length}</Badge></SidebarGroupLabel>
        <SidebarMenu>
          <SidebarMenuItem><SidebarMenuButton isActive={!character} onClick={() => filter("")}><Users /><span>All characters</span></SidebarMenuButton><SidebarMenuBadge>{total}</SidebarMenuBadge></SidebarMenuItem>
          {counts.map(([id, count]) => <SidebarMenuItem key={id}><SidebarMenuButton className="h-11" isActive={character === id} onClick={() => filter(character === id ? "" : id)} title={id}>
            <Avatar className="size-7 rounded-md"><AvatarImage src={mediaUrl(videoId, references.get(id))} alt="" className="object-cover" /><AvatarFallback className="rounded-md text-[10px]">{id.split("_").at(-1)}</AvatarFallback></Avatar>
            <span>{id.replace("character_", "Character ")}</span>
          </SidebarMenuButton><SidebarMenuBadge>{count}</SidebarMenuBadge></SidebarMenuItem>)}
          {unknown > 0 && <SidebarMenuItem><SidebarMenuButton isActive={character === "unknown"} onClick={() => filter(character === "unknown" ? "" : "unknown")}><ScanFace /><span>Unidentified</span></SidebarMenuButton><SidebarMenuBadge>{unknown}</SidebarMenuBadge></SidebarMenuItem>}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
    <SidebarFooter><div className="flex items-center gap-3 rounded-lg border bg-background/50 px-3 py-3">
      <HardDrive className="size-4 shrink-0 text-muted-foreground" /><div className="grid gap-0.5"><span className="text-xs font-medium">Local library</span><span className="text-[11px] text-muted-foreground">Saved video analysis</span></div>
      <Badge variant="outline" className="ml-auto text-[10px]">Local</Badge>
    </div></SidebarFooter>
  </Sidebar>
}

