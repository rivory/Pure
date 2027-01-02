import * as React from "react"

const MOBILE_BREAKPOINT = 768

// Whether the sidebar is a sheet over the content now. The window cannot be made
// that narrow, but on Windows Ctrl and the wheel zoom the page, which then
// counts fewer pixels.
export const isMobileWidth = () => window.innerWidth < MOBILE_BREAKPOINT

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined)

  React.useEffect(() => {
    const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
    const onChange = () => {
      setIsMobile(isMobileWidth())
    }
    mql.addEventListener("change", onChange)
    setIsMobile(isMobileWidth())
    return () => mql.removeEventListener("change", onChange)
  }, [])

  return !!isMobile
}
