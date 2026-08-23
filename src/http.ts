import { fetch as tauriFetch } from "@tauri-apps/plugin-http";

const inTauri = "__TAURI_INTERNALS__" in window;

/**
 * Uses the Tauri HTTP plugin inside the desktop app so requests are made from
 * Rust and are not subject to browser CORS, and falls back to the browser
 * fetch when the frontend runs in a plain browser (vite dev).
 */
export const httpFetch: typeof fetch = inTauri
  ? (tauriFetch as typeof fetch)
  : window.fetch.bind(window);
