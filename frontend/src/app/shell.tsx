import { AppSidebar } from "@/app/sidebar"
import { ErrorBoundary } from "@/app/error-boundary"
import { useUiStore } from "@/app/ui-store"
import { useActiveConnection } from "@/features/connections/queries"
import { QueryTabs } from "@/features/sql/query-tabs"
import { TabSelect } from "@/features/sql/tab-select"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbSeparator,
} from "@/shared/ui/breadcrumb"
import { Separator } from "@/shared/ui/separator"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/shared/ui/sidebar"
import { Toaster } from "@/shared/ui/sonner"
import { cn } from "@/shared/lib/utils"
import { strings } from "@/shared/strings"

// The layout under the title bar: the sidebar, the header with the breadcrumb,
// and the content area of the SQL mode.
export function Shell() {
  const selectedConnection = useActiveConnection()
  const sidebarOpen = useUiStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen)

  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
      <AppSidebar />
      <div
        id="content"
        className={cn(
          "max-w-full w-full ml-auto",
          "peer-data-[state=collapsed]:w-[calc(100%-var(--sidebar-width-icon))]",
          "peer-data-[state=expanded]:w-[calc(100%-var(--sidebar-width))]",
          "transition-[width] ease-linear duration-200",
          "h-svh flex flex-col",
        )}
      >
        <SidebarInset>
          <header className="flex h-16 shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-[[data-collapsible=icon]]/sidebar-wrapper:h-12">
            <div className="flex items-center gap-2 px-4">
              <SidebarTrigger className="-ml-1" />
              <Separator orientation="vertical" className="mr-2 h-4" />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem className="hidden md:block">
                    <BreadcrumbLink href="#">
                      {strings.app.breadcrumbQueries}
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator className="hidden md:block" />
                  <BreadcrumbItem>
                    <TabSelect />
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>
          </header>
          <div className="flex flex-1 flex-col gap-4 p-2 pt-0">
            <div className="flex-1 rounded-xl bg-muted/50 md:min-h-min">
              <ErrorBoundary>
                <QueryTabs selectedConnection={selectedConnection} />
              </ErrorBoundary>
            </div>
          </div>
        </SidebarInset>
        <Toaster />
      </div>
    </SidebarProvider>
  )
}
