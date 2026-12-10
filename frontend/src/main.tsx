import { createRoot } from "react-dom/client"
import "./style.css"
import App from "./App"
import { ThemeToggle } from "@/features/settings/theme-toggle"
import { Providers } from "@/app/providers"

const container = document.getElementById("root")
const root = createRoot(container!)

root.render(
  <Providers>
    <ThemeToggle />
    <App />
  </Providers>,
)
