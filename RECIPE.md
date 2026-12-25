# Quota Bar

A compact 34px sidebar footer mod for the Herdr desktop app that merges the machine switcher, settings button, and live AI coding harness quota/status chips into a single bar. Clicking any chip—or the overflow ellipsis button when the sidebar narrows—opens a detail popover with progress bars, reset countdowns, and CLI metadata. Works on Windows, macOS, and Linux.

![Quota Bar](preview.png)

## What you see

- A single `34px` horizontal bar docked at `sidebar-footer` inside `main-quota.json`, using `theme().chrome` background and a `1px` top hairline in `theme().border`.
- Left side (when `props().footer !== false`): a `24×24` machine button (`monitor.svg` or `server.svg` from `mods/workspace-chrome/`) followed by a `1×14` vertical divider.
- Center: one compact `22px`-tall chip per detected harness (`13px` icon, `5px` status dot with a `1px` `chrome` border, and either the minimum remaining percentage such as `90%`, `!` for warnings, or `—` when no percentage is exposed).
  - Full-color icons (`antigravity`, `claude`, `codex`, `amp`, `kimi`, `kiro`, `crush`) render via `image()`.
  - Monochrome icons (`cursor`, `copilot`, `gemini`, `opencode`, `goose`, `grok`, `ollama`, `pi`, `qoder`, `hermes`, `mastracode`, `aider`) render via `svg().text_color(theme().foreground)` so they stay legible in both light and dark themes.
- Overflow: when chips would approach the right-side controls, trailing chips collapse into a `22×22` SVG three-dot button (`mods/quota-bar/more.svg`).
- Right side: a `24×24` refresh button (`mods/quota-bar/refresh.svg`, swapping to `mods/workspace-chrome/spinner.svg` with `.spin(900)` while loading) and, when `footer !== false`, a `24×24` settings button (`mods/workspace-chrome/settings.svg`) with the `5px` accent update dot from `updates()`.
- Narrow rail (`< 130` logical px): collapses to a centered `%` button (plus the settings button when `footer !== false`).
- Detail popover (`348×440`, `kind: "popup"`): header with refresh and close (`mods/workspace-chrome/x.svg`) buttons, wrapping tab pills (`All` plus each detected harness short code), cards showing `6px` progress bars and `clock.svg` reset countdowns (for Antigravity) or key/value metadata and hints (for other CLIs), and a footer with last-updated text and `Auto-refresh: 5m`.

## How it behaves

- Detects installed CLIs in `PATH` on mount and every 5 minutes (paused while `window()?.visible === false`).
- Severity colors use theme tokens: `done` (`>= 50%`), `working` (`20–49%` or warning state), `blocked` (`< 20%` or error), and `dim` (presence only / unknown).
- Clicking a chip opens the detail popover filtered to that harness; clicking the `…` overflow button (or `%` in rail mode) opens it on `All`.
- Clicking the refresh icon in either the bar or popover triggers a shared refresh via `setShared("quota-bar.loading", timestamp)`.
- Clicking the machine icon opens Herdr's `sheet-side` machines popup; clicking settings runs `app.settings`.
- Command palette entry: `Harness Quotas & Usage` (`mod.open` with `{ name: "quota-bar" }`).

## Built from

- Layout: `layouts/main-quota.json` (clone of `main` with `sidebar-footer` set to `{ "mod": "quota-bar" }`, height `34px`).
- Mod files in `mods/quota-bar/`:
  - `mod.json`: `"place": "none"` and command palette registration.
  - `main.js`: `View` handling both the compact strip/footer and the detail popover (`props().view === "detail"` or `props().overlay`).
  - `collectors.js`: OS-aware probing (`where.exe` on Windows, `which` on macOS/Linux) for 19 CLIs:
    - Live quota: `agy` (`agy usage --output-format json`).
    - Live status/version: `cursor-agent` (`cursor-agent.cmd` fallback on Windows, runs `about`), `copilot` (`--version`, detects VS Code shim).
    - Presence + `--version`: `claude`, `codex`, `gemini`, `opencode`, `amp`, `aider`, `goose`, `grok`, `kimi`, `kiro-cli`/`kiro`, `crush`, `ollama`, `pi`, `qodercli`/`qoder`, `hermes`, `mastracode`.
  - `refresh.svg`, `more.svg`: monochrome vector icons (`currentColor`).
- Shipped Herdr assets reused: `icons/*.svg` and `mods/workspace-chrome/{monitor,server,settings,spinner,clock,x}.svg`.
- `herdr` APIs used: `exec`, `window`, `settings`, `spaces`, `updates`, `theme`, `shared`, `setShared`, `props`, `openOverlay`, `closeOverlay`, `run`, `checking`.
- Shared keys: `"quota-bar.data"` (snapshot) and `"quota-bar.loading"` (numeric timestamp lock with 30s stale expiration).

## Watch out

- `exec()` returns `{ code, stdout, stderr }` (not `status`).
- Hot-reloading while a refresh is in flight cancels the old task before `finally`; `"quota-bar.loading"` stores a timestamp with a `30_000ms` expiry and resets in `init()` so the spinner never gets stuck.
- `on_size_change` reports window pixels; divide by `Number(settings()?.zoom) || 1` before computing chip overflow.
- Guard `init()` side effects with `if (checking()) return;` so `herdr-app check` stays clean.
- When `footer` is `true` (default), the machine button opens the shipped `sheet-side` mod. Pass `"props": { "footer": false }` if embedding `quota-bar` inside a layout without `sheet-side` or with its own footer.
- On Windows, PowerShell execution policy can block `cursor-agent.ps1`; `collectors.js` prefers `cursor-agent.cmd` on Windows.
- Only `agy` currently exposes structured percentage quotas locally; other CLIs show live status, version, or presence until they offer a local quota command.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/quota-bar` exits `0`.
- `herdr-app status` reports `"layout": "main-quota"` and `"errors": []`.
- Monochrome harness icons stay crisp in both dark and light themes.
- Resizing the sidebar narrower collapses excess chips into the SVG `more.svg` overflow button before touching the right-side controls, and clicking it opens the popover on `All`.
- Clicking refresh spins `spinner.svg` and returns to `refresh.svg` without getting stuck.
