import { Component, type ErrorInfo, type ReactNode } from "react"
import { strings } from "@/shared/strings"
import { Button } from "@/shared/ui/button"

interface ErrorBoundaryProps {
  readonly children: ReactNode
}

interface ErrorBoundaryState {
  error: Error | null
}

// Catches an error thrown while rendering its children, so that a bug in one
// part of the screen does not blank the whole window. "Try again" renders the
// children again.
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Render error", error, info.componentStack)
  }

  private reset = () => this.setState({ error: null })

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div
        role="alert"
        className="flex flex-col items-center justify-center gap-3 p-8 text-center"
      >
        <h2 className="text-lg font-semibold">
          {strings.common.defaultErrorTitle}
        </h2>
        <p className="text-sm text-muted-foreground">
          {strings.app.crashDescription}
        </p>
        <pre className="max-w-full overflow-auto rounded bg-muted p-2 text-xs">
          {error.message}
        </pre>
        <Button variant="secondary" size="sm" onClick={this.reset}>
          {strings.common.tryAgain}
        </Button>
      </div>
    )
  }
}
