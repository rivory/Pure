import { isMac } from "@/shared/lib/platform"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"

const text = strings.firstRun

export const addShortcut = isMac ? text.addShortcutMac : text.addShortcutOther

// The label of the Add button: its text and the key that does the same.
function AddLabel() {
  return (
    <>
      {text.welcome.add}
      <kbd className="rounded border border-current px-1 font-mono text-xs">
        {addShortcut}
      </kbd>
    </>
  )
}

// Hovering or focusing the button puts the plug in the socket (see Figure), so
// the keyboard gets what the pointer does.
export function WelcomeText({
  onAdd,
  onSkip,
  onHold,
  onRelease,
}: {
  onAdd: () => void
  onSkip: () => void
  onHold: () => void
  onRelease: () => void
}) {
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <h1 className="fr-in text-display text-ps-text">{text.welcome.title}</h1>
      <p className="fr-in text-base text-ps-text2">{text.welcome.intro}</p>
      <div className="fr-in mt-3 flex gap-2">
        <Button
          type="button"
          onClick={onAdd}
          onPointerEnter={onHold}
          onPointerLeave={onRelease}
          onFocus={onHold}
          onBlur={onRelease}
        >
          <AddLabel />
        </Button>
        <Button type="button" variant="ghost" onClick={onSkip}>
          {text.welcome.skip}
        </Button>
      </div>
    </div>
  )
}

// What is left of the app when the user skips: a note instead of a query.
export function SkippedText({
  onAdd,
  onHold,
  onRelease,
}: {
  onAdd: () => void
  onHold: () => void
  onRelease: () => void
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <h2 className="fr-in text-xl font-medium text-ps-text">
        {text.skipped.title}
      </h2>
      <p className="fr-in text-base text-ps-text2">{text.skipped.intro}</p>
      <Button
        type="button"
        className="fr-in mt-2"
        onClick={onAdd}
        onPointerEnter={onHold}
        onPointerLeave={onRelease}
        onFocus={onHold}
        onBlur={onRelease}
      >
        <AddLabel />
      </Button>
    </div>
  )
}
