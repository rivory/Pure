# pureSQL: notes for Claude Code

- **The UI is designed on a canvas.** Before building or changing any screen, read `docs/design-canvas.md` (link, how to open it with the MCP tools, where each screen is) and open the matching canvas file. Do not draw a screen from memory.
- The plan is `docs/build-plan.md`; the product picture is `docs/product-context.md`; open design questions are in `docs/ideas.md`.
- Every change ends with the commands to try it (`git checkout <branch>`, `npm install` if the dependencies changed, `wails dev`) and numbered manual test steps.
- Run `scripts/check.sh` before opening a PR. The frontend tests need Node 22.19 or newer.
- `main` is PR-only: never push to it.
