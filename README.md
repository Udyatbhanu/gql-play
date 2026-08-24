# GQL Play

A standalone desktop GraphQL playground built with [Tauri 2](https://tauri.app), React and TypeScript.
Point it at any GraphQL endpoint, hit **CONNECT** to introspect the schema, then browse the
queries / mutations / subscriptions it exposes and execute them.

## Features

- Endpoint bar with `POST` target, editable request headers (JSON) and **CONNECT** to introspect.
- Sidebar with `QUE` / `MUT` / `SUB` / `SAV` tabs, per-tab counts, a filter/search box (searches
  operation names on `QUE`/`MUT`/`SUB`, saved names on `SAV`) and deprecated-operation strike-through.
- Auto-generated operation document (variables definitions plus the leaf fields of the return type)
  in an editable query editor, with a draggable split against the result pane.
- `RESPONSE` / `VARIABLES` / `HEADERS` result tabs, syntax-highlighted JSON and request timing.
- Arguments inspector for the selected operation (type, description, default).
- `Ctrl+Enter` / `Cmd+Enter` executes the current document.
- **SAVE** a query/mutation document (with its variables) under a custom name; saved entries live
  under the `SAV` tab, scoped to the current endpoint, and can be searched, reloaded, or deleted.
- The endpoint, headers, and your saved queries persist across restarts (see
  [Data persistence](#data-persistence) below).

Requests are made through the Tauri HTTP plugin, i.e. from Rust rather than the webview, so any
endpoint can be called without running into browser CORS restrictions.

## Development

Requirements: Node.js 20.19+ (or 22.12+) and a stable Rust toolchain, plus per-platform
prerequisites from the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/):

- **macOS**: Xcode Command Line Tools (`xcode-select --install`).
- **Windows**: Microsoft C++ Build Tools and the WebView2 runtime (preinstalled on recent Windows).
- **Linux**: `libwebkit2gtk-4.1-dev`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`,
  `librsvg2-dev`, `build-essential`, `pkg-config`.

```bash
npm install
npm run tauri dev     # run the desktop app (frontend + Rust shell, hot-reloaded)
npm run dev            # frontend only, in a plain browser (vite) — no Tauri HTTP plugin, CORS applies
npm run build          # typecheck (tsc) + production build of the frontend into dist/
```

## Producing a release build

```bash
npm run tauri build   # builds the frontend, then compiles and bundles the desktop app
```

This produces platform-native installers/bundles under `src-tauri/target/release/bundle/`:

- **macOS**: `macos/GQL Play.app` and `dmg/GQL Play_<version>_<arch>.dmg`
- **Windows**: `msi/GQL Play_<version>_<arch>.msi` and `nsis/GQL Play_<version>_<arch>-setup.exe`
- **Linux**: `deb/`, `rpm/`, and `appimage/` bundles

The unbundled release binary itself is at `src-tauri/target/release/gql-play` (or `gql-play.exe`
on Windows). Bundle targets can be narrowed by editing `bundle.targets` in
`src-tauri/tauri.conf.json` (currently `"all"`).

## Configuration

By default the app is allowed to reach **any** `http://` or `https://` host and port — see the
`http:default` permission scope in `src-tauri/capabilities/default.json`. This is intentional: the
app is meant to introspect and query arbitrary GraphQL endpoints, including local ones like
`http://localhost:8080/graphql`. If you need to restrict this (e.g. for a locked-down build),
narrow the `allow` entries there — see the
[URL Pattern scope docs](https://v2.tauri.app/plugin/http-client/#permissions) for the syntax.

## Data persistence

The current endpoint, request headers, and any saved queries are stored in the webview's
`localStorage`, scoped to how the app is running:

- In the Tauri desktop app (`npm run tauri dev` / a built bundle), this is the Tauri webview's own
  storage.
- In a plain browser (`npm run dev`), this is that browser profile's `localStorage`.

These two are **not** shared — data saved in one won't appear in the other. There is no server-side
or file-based persistence; clearing the webview's site data (or running in a private window) resets
everything.
