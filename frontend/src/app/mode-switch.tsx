import { useUiStore, type Mode } from "@/app/ui-store"
import { noDrag, stopDoubleClick } from "@/app/window-drag"
import { cn } from "@/shared/lib/utils"
import { AI_ENABLED } from "@/shared/lib/features"
import { strings } from "@/shared/strings"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/shared/ui/tooltip"

const segment = "h-full rounded-md px-3 text-ps-text2 whitespace-nowrap"

// The SQL / Ask AI switch of the top bar. Both segments are buttons that say
// whether they are pressed. While AI_ENABLED is false, Ask AI stays a button
// that Tab reaches (aria-disabled, not disabled), looks greyed, does nothing
// and explains itself in a tooltip on hover and on focus.
export function ModeSwitch() {
  const mode = useUiStore((s) => s.mode)
  const setMode = useUiStore((s) => s.setMode)

  function segmentProps(target: Mode) {
    const pressed = mode === target
    return {
      type: "button" as const,
      "aria-pressed": pressed,
      className: cn(
        segment,
        pressed ? "bg-ps-raise text-ps-text" : "hover:bg-ps-raise",
      ),
      onClick: () => setMode(target),
    }
  }

  return (
    <div
      role="group"
      aria-label={strings.app.modeLabel}
      className="inline-flex h-8 gap-0.5 rounded-lg border border-ps-line p-0.5"
      style={noDrag}
      onDoubleClick={stopDoubleClick}
    >
      <button {...segmentProps("sql")}>{strings.app.modeSql}</button>
      {AI_ENABLED ? (
        <button {...segmentProps("ask-ai")}>{strings.app.modeAskAi}</button>
      ) : (
        <TooltipProvider delayDuration={100} disableHoverableContent>
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                aria-disabled="true"
                aria-pressed={false}
                className={cn(segment, "cursor-not-allowed text-ps-muted")}
              >
                {strings.app.modeAskAi}
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom" align="start">
              {strings.app.askAiLater}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  )
}
