import { useState, useEffect, useCallback } from "react"
import { model } from "../wailsjs/go/models"
import {
  ListConnections,
  SetActiveConnection,
} from "../wailsjs/go/app/ConnectionsAPI"
import { TitleBarPressedDouble } from "../wailsjs/go/app/WindowAPI"
import { AppSidebar } from "@/app/sidebar"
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
import { cn } from "@/shared/lib/utils"
import { Toaster } from "@/shared/ui/sonner"
import { toastFailure } from "@/shared/toast"
import { strings } from "@/shared/strings"
import { QueryTabs } from "@/features/sql/query-tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select"
import { TableInfo } from "@/features/sql/types"
import type { Tab } from "@/features/sql/query-tabs"

export default function Page() {
  const [connections, SetConnections] = useState(Array<model.Connection>)
  const [selectedConnection, setSelectedConnection] =
    useState<model.Connection>()
  const [connected, setConnected] = useState(false)
  const [isSearchVisible, setIsSearchVisible] = useState(false)

  const [activeTab, setActiveTab] = useState("1")
  const [tabs, setTabs] = useState<Tab[]>([
    {
      id: "1",
      title: strings.sql.queryTabTitle("1"),
      queryState: {
        queryText: "",
        results: null,
      },
    },
  ])
  // Kept for the table info call, which is disabled until the query engine is back (loadTableInfo).
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [tables, setTables] = useState<TableInfo[]>([])

  // Add a new tab
  const addNewTab = useCallback(() => {
    // Find the next available query number
    const usedNumbers = tabs.map((tab) => {
      const match = tab.title.match(/Query (\d+)/)
      return match ? parseInt(match[1], 10) : 0
    })
    const nextNumber = Math.max(...usedNumbers, 0) + 1

    const newId = String(nextNumber)
    const newTitle = strings.sql.queryTabTitle(newId)

    setTabs((prevTabs) => [
      ...prevTabs,
      {
        id: newId,
        title: newTitle,
        queryState: {
          queryText: "",
          results: null,
        },
      },
    ])
    setActiveTab(newId)
  }, [tabs])

  // TODO: move this into a shortcut file maybe where we declare all shortcuts ?
  // Keyboard shortcut handler (Cmd+T, Cmd+K)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+T on Mac (or Ctrl+T on Windows/Linux)
      if ((e.metaKey || e.ctrlKey) && e.key === "t") {
        e.preventDefault() // Prevent the browser default behaviour
        addNewTab()
      }

      // Cmd+K toggles the search field
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault()
        setIsSearchVisible((prev) => !prev)
      }
    }

    // Add the event listener
    window.addEventListener("keydown", handleKeyDown)

    // Remove the event listener when the component unmounts
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [addNewTab])

  const loadTableInfo = useCallback(async () => {
    if (!selectedConnection) return
    try {
      // const info = await GetTableInfo(selectedConnection) TODO: fix call
      // setTables(info)
      // if (info.length > 0) {
      // 	setActiveTab(info[0].name)
      // }
    } catch (err) {
      console.error("Failed to load table info", err)
    }
  }, [selectedConnection])

  const refreshConnection = useCallback(() => {
    ListConnections()
      .then((result) => {
        SetConnections(result)
        // Keep the current choice, otherwise take the first connection.
        if (result.length > 0) {
          setSelectedConnection((current) => current ?? result[0])
        }
      })
      .catch((err) => {
        console.error(err)
        toastFailure(
          strings.connections.loadFailedTitle,
          err instanceof Error ? err.message : strings.common.genericError,
        )
      })
  }, [])

  useEffect(() => {
    if (selectedConnection) {
      loadTableInfo()

      SetActiveConnection(selectedConnection)
        .then(() => {
          console.log("connected to db ")
          setConnected(true)
        })
        .catch((err) => {
          console.error(err) // TODO: better error handling
          toastFailure(
            strings.connections.setActiveFailedTitle,
            err instanceof Error ? err.message : strings.common.genericError,
          )
        })
    }
  }, [selectedConnection, loadTableInfo])

  useEffect(() => {
    refreshConnection()
  }, [refreshConnection])

  return (
    <div>
      <div
        className="w-full size-9 py-1 text-center text-sm dark:bg-black dark:text-white bg-white text-black flex items-center justify-center"
        style={
          {
            "--wails-draggable": "drag",
          } as React.CSSProperties
        }
        onDoubleClick={() => {
          TitleBarPressedDouble()
        }}
      >
        {isSearchVisible ? (
          <div
            className="max-w-md w-full px-4"
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="text"
              placeholder={strings.app.searchPlaceholder}
              className="w-full px-3 py-1 rounded border dark:border-gray-700 dark:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              autoFocus
              onBlur={() => setIsSearchVisible(false)}
              onClick={(e) => e.stopPropagation()}
            />
          </div>
        ) : (
          <span>{strings.app.searchHint}</span>
        )}
      </div>
      <SidebarProvider>
        <AppSidebar
          connections={connections}
          refreshConnection={refreshConnection}
          onSelectConnection={setSelectedConnection}
          connected={connected}
        />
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
                      <Select value={activeTab} onValueChange={setActiveTab}>
                        <SelectTrigger className="h-8 w-[200px]">
                          <SelectValue placeholder={strings.sql.selectQuery} />
                        </SelectTrigger>
                        <SelectContent>
                          {tabs.map((tab) => (
                            <SelectItem key={tab.id} value={tab.id}>
                              {tab.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </BreadcrumbItem>
                  </BreadcrumbList>
                </Breadcrumb>
              </div>
            </header>
            <div className="flex flex-1 flex-col gap-4 p-2 pt-0">
              <div className="flex-1 rounded-xl bg-muted/50 md:min-h-min">
                <QueryTabs
                  selectedConnection={selectedConnection}
                  activeTab={activeTab}
                  onActiveTabChange={setActiveTab}
                  tabs={tabs}
                  onTabsChange={(newTabs) => setTabs(newTabs)}
                  onAddTab={addNewTab}
                />
              </div>
            </div>
          </SidebarInset>
          <Toaster />
        </div>
      </SidebarProvider>
    </div>
  )
}
