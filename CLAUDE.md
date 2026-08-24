# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

GQL Play is a standalone desktop GraphQL playground built with Tauri 2, React 19, and TypeScript. Point it at any GraphQL endpoint, introspect the schema, browse queries/mutations/subscriptions, and execute them. Requests are made through the Tauri HTTP plugin (i.e. from Rust, not the webview), so it isn't subject to browser CORS restrictions when run as the desktop app.

## Commands

Requirements: Node.js 20.19+ (or 22.12+), a stable Rust toolchain, and (on Linux) the Tauri system deps (`libwebkit2gtk-4.1-dev`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `build-essential`, `pkg-config`).

```bash
npm install
npm run tauri dev     # run the desktop app (frontend + Rust shell)
npm run dev            # frontend only in a plain browser (vite) — CORS applies, no Tauri HTTP plugin
npm run build          # tsc typecheck + vite build of the frontend
npm run tauri build    # produce a release desktop bundle
```

There is no test suite or linter configured — `npm run build` (which runs `tsc` with strict mode) is the only automated correctness check.

## Architecture

The entire frontend is essentially five files under `src/`:

- **`src/graphql.ts`** — all GraphQL logic, framework-free. Holds the introspection query, `buildSchema()` (turns the raw introspection result into `queries`/`mutations`/`subscriptions` operation lists plus a `types` lookup by name), `buildOperationDocument()` (auto-generates an executable query/mutation document by walking the return type for scalar/enum leaf fields), `buildVariables()` (stub variable values from arg types/defaults), and `highlightJson()` (regex-based JSON syntax highlighting for the response pane, returns HTML rendered via `dangerouslySetInnerHTML`).
- **`src/http.ts`** — a single `httpFetch` export that switches between the Tauri HTTP plugin (`@tauri-apps/plugin-http`, detected via `"__TAURI_INTERNALS__" in window`) and plain browser `fetch`. This is the one place that knows whether the app is running inside Tauri or in a browser dev server.
- **`src/storage.ts`** — thin `localStorage` wrapper (`loadSession`/`saveSession`, `loadSavedQueries`/`persistSavedQueries`) used to persist the current endpoint/headers and named saved queries across restarts. All reads/writes are wrapped in try/catch since `localStorage` can throw (private mode, disabled storage). Persistence is per-webview: the Tauri app and a plain-browser `npm run dev` session do **not** share storage.
- **`src/App.tsx`** — the whole UI as one component: endpoint bar + headers editor, sidebar (operation kind tabs, filter, operation list, saved-queries section), query editor / result split pane (draggable), a SAVE flow (inline name input, persisted via `storage.ts`), and an arguments inspector. All styling is inline `style={}` objects reading CSS custom properties from `src/theme.css` (no CSS-in-JS library, no Tailwind). Also defines `errorMessage()`, which normalizes thrown values into a display string — necessary because Tauri's `invoke` (used internally by the HTTP plugin) rejects with a plain string rather than an `Error` on request failures (e.g. connection refused), not just the usual `Error` instances.
- **`src/theme.css`** — defines the dark theme as CSS custom properties on `:root` (`--bg`, `--accent`, `--query-color`/`--mutation-color`/`--sub-color` per operation kind, etc.) plus a few utility classes (`.gql-editor`, `.response-view`, `.pulse-accent`, `.tab-btn`, `.op-item`). Change the theme here, not by hardcoding colors in `App.tsx`.

There is no state management library or router — everything is `useState`/`useCallback`/`useRef` in `App.tsx`. There's no separate API layer beyond `http.ts` + the raw GraphQL POST bodies built inline in `App.tsx`. `parsedHeaders()` merges the user's headers JSON over a `Content-Type: application/json` default and throws on invalid JSON (surfaced via `errorMessage()`) rather than silently dropping headers.

**Loading a saved query** looks up the matching operation by `kind` + name in the *currently connected* schema (not the schema at save time) — if the endpoint hasn't been (re)connected yet, or the operation no longer exists, it shows an error via `connectError` instead of loading.

**Sidebar tabs**: `kind` is typed `SidebarTab = OperationKind | "saved"`, so there are four tabs — `QUE`/`MUT`/`SUB` (schema operations, filtered by `filter` against the operation name) plus `SAV` (saved queries for the current `endpoint`, filtered by `filter` against the saved label/operation name). Loading a saved query does **not** switch `kind` — it stays on whichever tab you're browsing, so you can load several saved items in a row without being bounced to the operation's own kind tab. Because of that, per-kind coloring (the QUERY/MUTATION/SUBSCRIPTION label, the Q/M/S sidebar badges, arg-type color) always derives from a specific operation's own `kind` via the `colorForKind()` helper, never from the active tab — the active tab has no color of its own once "saved" is a valid tab value.

### Tauri shell (`src-tauri/`)

- `src-tauri/src/lib.rs` — the entire Rust side: a `tauri::Builder` wiring up `tauri-plugin-http` (for CORS-free requests) and `tauri-plugin-opener`. No custom Tauri commands are defined; the frontend talks to the Rust HTTP plugin directly via its JS bindings, not via `invoke()`.
- `src-tauri/capabilities/default.json` — grants the main window `http:default` access to `http://*:*` and `https://*:*` (any host **and port** — the bare `http://*` form only matches the protocol's default port, 80/443, per the [URL Pattern spec](https://urlpattern.spec.whatwg.org/) Tauri scopes use, which silently blocks non-default ports like `localhost:8080`). If a new Tauri plugin/permission is ever needed, it goes here.
- `src-tauri/tauri.conf.json` — dev server is fixed to port 1420 (`vite.config.ts` enforces `strictPort: true` to match), frontend build output is `../dist`.

### Data flow

`endpoint` + `headers` (raw JSON textarea) → CONNECT sends `INTROSPECTION_QUERY` via `httpFetch` → `buildSchema()` produces the `Schema` → selecting an operation calls `buildOperationDocument()`/`buildVariables()` to seed the editable query/variables textareas → RUN sends the current document via `httpFetch` and renders the JSON response (highlighted) in the result pane.
