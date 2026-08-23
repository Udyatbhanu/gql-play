# GQL Play

A standalone desktop GraphQL playground built with [Tauri 2](https://tauri.app), React and TypeScript.
Point it at any GraphQL endpoint, hit **CONNECT** to introspect the schema, then browse the
queries / mutations / subscriptions it exposes and execute them.

## Features

- Endpoint bar with `POST` target, editable request headers (JSON) and **CONNECT** to introspect.
- Sidebar with `QUE` / `MUT` / `SUB` tabs, operation counts, a filter box and deprecated-operation
  strike-through.
- Auto-generated operation document (variables definitions plus the leaf fields of the return type)
  in an editable query editor, with a draggable split against the result pane.
- `RESPONSE` / `VARIABLES` / `HEADERS` result tabs, syntax-highlighted JSON and request timing.
- Arguments inspector for the selected operation (type, description, default).
- `Ctrl+Enter` / `Cmd+Enter` executes the current document.

Requests are made through the Tauri HTTP plugin, i.e. from Rust rather than the webview, so any
endpoint can be called without running into browser CORS restrictions.

## Development

Requirements: Node.js 20.19+ (or 22.12+), a stable Rust toolchain, and the Tauri Linux system
dependencies (`libwebkit2gtk-4.1-dev`, `libxdo-dev`, `libssl-dev`,
`libayatana-appindicator3-dev`, `librsvg2-dev`, `build-essential`, `pkg-config`).

```bash
npm install
npm run tauri dev     # run the desktop app
npm run build         # typecheck + build the frontend
npm run tauri build   # produce a release bundle
```

The frontend can also be run in a plain browser with `npm run dev` (CORS applies there, since the
Tauri HTTP plugin is unavailable).
