import type { OperationKind } from "./graphql";

const SESSION_KEY = "gql-play:session";
const SAVED_QUERIES_KEY = "gql-play:saved-queries";

export interface Session {
  endpoint: string;
  headers: string;
}

export interface SavedQuery {
  id: string;
  endpoint: string;
  kind: OperationKind;
  operationName: string;
  label: string;
  document: string;
  variables: string;
  savedAt: number;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // localStorage unavailable (e.g. private mode) — silently skip persistence
  }
}

export function loadSession(): Session | null {
  return readJson<Session>(SESSION_KEY);
}

export function saveSession(session: Session): void {
  writeJson(SESSION_KEY, session);
}

export function loadSavedQueries(): SavedQuery[] {
  return readJson<SavedQuery[]>(SAVED_QUERIES_KEY) ?? [];
}

export function persistSavedQueries(queries: SavedQuery[]): void {
  writeJson(SAVED_QUERIES_KEY, queries);
}
