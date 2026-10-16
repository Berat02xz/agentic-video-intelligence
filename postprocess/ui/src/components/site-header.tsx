/** The dashboard-01 header keeps navigation and workspace actions in one place. */
import type { ReactNode } from "react"
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"

export function SiteHeader({ view, actions }: { view: string; actions: ReactNode }) {
  return <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b">
    <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
      <SidebarTrigger className="-ml-1" />
      <Separator orientation="vertical" className="mx-2 data-[orientation=vertical]:h-4" />
      <Breadcrumb><BreadcrumbList>
        <BreadcrumbItem className="hidden sm:block">Video library</BreadcrumbItem><BreadcrumbSeparator className="hidden sm:block" />
        <BreadcrumbItem><BreadcrumbPage>{view === "overview" ? "Analysis overview" : "Scene explorer"}</BreadcrumbPage></BreadcrumbItem>
      </BreadcrumbList></Breadcrumb>
      <div className="ml-auto flex items-center gap-1">{actions}</div>
    </div>
  </header>
}

