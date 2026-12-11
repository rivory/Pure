import { createRoot } from "react-dom/client"
import "./style.css"
import App from "./App"
import { ErrorBoundary } from "@/app/error-boundary"
import { Providers } from "@/app/providers"

const container = document.getElementById("root")
const root = createRoot(container!)

root.render(
  <Providers>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </Providers>,
)
