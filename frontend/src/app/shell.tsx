import type { MouseEvent } from "react"
import { SaveDialogs } from "@/features/sql/save-dialogs"
import { CommandPalette } from "@/app/commands/palette"
import { PaletteConnectionDialogs } from "@/app/connection-dialogs"
import { AppSidebar } from "@/app/sidebar"
import { ErrorBoundary } from "@/app/error-boundary"
import { TopBar } from "@/app/top-bar"
import { useUiStore } from "@/app/ui-store"
import { useActiveConnection } from "@/features/connections/queries"
import { RelationsLayer } from "@/features/relations/relations-layer"
import { useRefreshAfterDdl } from "@/features/schema/refresh"
import { SettingsDialog } from "@/features/settings/settings-dialog"
import { PasswordPromptDialog } from "@/features/connections/password-prompt-dialog"
import { SSHTrustDialog } from "@/features/connections/ssh-trust-dialog"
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
import { strings } from "@/shared/strings"

const MAIN_ID = "main"

// Moves focus to the content by hand: a plain #main link would also change the
// address of the page, which means nothing in a desktop window.
function skipToContent(e: MouseEvent<HTMLAnchorElement>) {
  e.preventDefault()
  document.getElementById(MAIN_ID)?.focus()
}

// The whole window: the skip link, the top bar across the full width, and under
// it the sidebar (a navigation landmark) next to the content (the main one).
// Nothing scrolls the page: the content area scrolls inside itself.
export function Shell() {
  const selectedConnection = useActiveConnection()
  useRefreshAfterDdl()
  const sidebarOpen = useUiStore((s) => s.sidebarOpen)
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen)
  const settingsOpen = useUiStore((s) => s.settingsOpen)
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen)

  return (
    <div className="flex h-svh flex-col overflow-hidden">
      <a
        href={`#${MAIN_ID}`}
        onClick={skipToContent}
        className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-12 focus:z-50 focus:rounded-lg focus:border focus:border-ps-line focus:bg-ps-card focus:px-3 focus:py-1.5 focus:text-ps-text focus:shadow-ps"
      >
        {strings.app.skipToContent}
      </a>
      <TopBar />
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        className="min-h-0 flex-1"
      >
        <AppSidebar />
        <SidebarInset
          id={MAIN_ID}
          tabIndex={-1}
          className="overflow-auto focus:outline-none"
        >
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-ps-line px-3">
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
          <div className="min-h-0 flex-1">
            <ErrorBoundary>
              <QueryTabs selectedConnection={selectedConnection} />
            </ErrorBoundary>
          </div>
        </SidebarInset>
      </SidebarProvider>
      <RelationsLayer />
      <CommandPalette />
      <SaveDialogs />
      <PaletteConnectionDialogs />
      <PasswordPromptDialog />
      <SSHTrustDialog />
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <Toaster />
    </div>
  )
}
