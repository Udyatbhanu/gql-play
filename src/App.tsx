import { useCallback, useEffect, useRef, useState } from "react";
import {
  buildOperationDocument,
  buildSchema,
  buildVariables,
  highlightJson,
  INTROSPECTION_QUERY,
  type Operation,
  type OperationKind,
  type Schema,
} from "./graphql";
import { httpFetch } from "./http";
import {
  loadSavedQueries,
  loadSession,
  persistSavedQueries,
  saveSession,
  type SavedQuery,
} from "./storage";
import "./theme.css";

function Logo({ size = 20, strokeWidth = 24 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 400 400" fill="none">
      <path
        d="M50 300 L200 20 L350 300 Z"
        stroke="var(--accent)"
        strokeWidth={strokeWidth}
        fill="none"
      />
      <circle cx="200" cy="20" r="22" fill="var(--accent)" />
      <circle cx="50" cy="300" r="22" fill="var(--accent)" />
      <circle cx="350" cy="300" r="22" fill="var(--accent)" />
      <line x1="50" y1="300" x2="350" y2="300" stroke="var(--accent)" strokeWidth={strokeWidth} />
    </svg>
  );
}

/**
 * Tauri's `invoke` (used internally by the HTTP plugin) rejects with whatever
 * the Rust side returns, which is often a plain string rather than an Error.
 */
function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || "Unknown error";
  if (typeof err === "string") return err;
  try {
    return JSON.stringify(err);
  } catch {
    return "Unknown error";
  }
}

type SidebarTab = OperationKind | "saved";
const TABS: SidebarTab[] = ["query", "mutation", "subscription", "saved"];
const RESULT_TABS = ["response", "variables", "headers"] as const;
type ResultTab = (typeof RESULT_TABS)[number];

function colorForKind(kind: OperationKind): string {
  return kind === "query"
    ? "var(--query-color)"
    : kind === "mutation"
      ? "var(--mutation-color)"
      : "var(--sub-color)";
}

export default function App() {
  const [endpoint, setEndpoint] = useState(
    () => loadSession()?.endpoint ?? "https://countries.trevorblades.com/",
  );
  const [headers, setHeaders] = useState(
    () => loadSession()?.headers ?? '{\n  "Content-Type": "application/json"\n}',
  );
  const [savedQueries, setSavedQueries] = useState<SavedQuery[]>(() => loadSavedQueries());
  const [showSaveBar, setShowSaveBar] = useState(false);
  const [saveLabel, setSaveLabel] = useState("");
  const [schema, setSchema] = useState<Schema | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [kind, setKind] = useState<SidebarTab>("query");
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Operation | null>(null);
  const [document, setDocument] = useState("");
  const [variables, setVariables] = useState("{}");
  const [response, setResponse] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [resultTab, setResultTab] = useState<ResultTab>("response");
  const [editorHeight, setEditorHeight] = useState(50);
  const [showHeaders, setShowHeaders] = useState(false);
  const dragging = useRef(false);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    saveSession({ endpoint, headers });
  }, [endpoint, headers]);

  useEffect(() => {
    persistSavedQueries(savedQueries);
  }, [savedQueries]);

  const parsedHeaders = useCallback((): Record<string, string> => {
    const result: Record<string, string> = { "Content-Type": "application/json" };
    const trimmed = headers.trim();
    if (!trimmed) return result;
    return { ...result, ...JSON.parse(trimmed) };
  }, [headers]);

  const connect = useCallback(async () => {
    setConnecting(true);
    setConnectError(null);
    setSchema(null);
    setSelected(null);
    setResponse(null);
    try {
      const res = await httpFetch(endpoint, {
        method: "POST",
        headers: parsedHeaders(),
        body: JSON.stringify({ query: INTROSPECTION_QUERY }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json = await res.json();
      if (json.errors) throw new Error(json.errors[0]?.message ?? "Introspection failed");
      const next = buildSchema(json.data);
      setSchema(next);
      setKind(
        next.queries.length ? "query" : next.mutations.length ? "mutation" : "subscription",
      );
    } catch (err) {
      setConnectError(errorMessage(err));
    } finally {
      setConnecting(false);
    }
  }, [endpoint, parsedHeaders]);

  const selectOperation = useCallback(
    (op: Operation) => {
      setSelected(op);
      setDocument(buildOperationDocument(op, schema));
      setVariables(buildVariables(op));
      setResponse(null);
      setRunError(null);
      setElapsed(null);
      setResultTab("response");
      setShowSaveBar(false);
    },
    [schema],
  );

  const confirmSaveQuery = useCallback(() => {
    if (!selected) return;
    try {
      const label = saveLabel.trim() || selected.name;
      const entry: SavedQuery = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        endpoint,
        kind: selected.kind,
        operationName: selected.name,
        label,
        document,
        variables,
        savedAt: Date.now(),
      };
      setSavedQueries((prev) => [...prev, entry]);
      setShowSaveBar(false);
    } catch (err) {
      setConnectError(`Failed to save query: ${errorMessage(err)}`);
    }
  }, [selected, saveLabel, endpoint, document, variables]);

  const loadSavedQuery = useCallback(
    (saved: SavedQuery) => {
      const pool =
        saved.kind === "query"
          ? schema?.queries
          : saved.kind === "mutation"
            ? schema?.mutations
            : schema?.subscriptions;
      const op = pool?.find((candidate) => candidate.name === saved.operationName);
      if (!op) {
        setConnectError(
          `Operation "${saved.operationName}" not found in the current schema — connect to the matching endpoint first.`,
        );
        return;
      }
      setSelected(op);
      setDocument(saved.document);
      setVariables(saved.variables);
      setResponse(null);
      setRunError(null);
      setElapsed(null);
      setResultTab("response");
      setShowSaveBar(false);
    },
    [schema],
  );

  const deleteSavedQuery = useCallback((id: string) => {
    setSavedQueries((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const run = useCallback(async () => {
    setRunning(true);
    setRunError(null);
    setResponse(null);
    const started = Date.now();
    try {
      let vars: unknown = {};
      try {
        vars = JSON.parse(variables);
      } catch {
        // ignore malformed variable JSON and send an empty object
      }
      const res = await httpFetch(endpoint, {
        method: "POST",
        headers: parsedHeaders(),
        body: JSON.stringify({ query: document, variables: vars }),
      });
      const json = await res.json();
      setElapsed(Date.now() - started);
      setResponse(JSON.stringify(json, null, 2));
      setResultTab("response");
    } catch (err) {
      setElapsed(Date.now() - started);
      setRunError(errorMessage(err));
    } finally {
      setRunning(false);
    }
  }, [endpoint, parsedHeaders, document, variables]);

  const startDrag = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    dragging.current = true;
    const onMove = (e: MouseEvent) => {
      if (!dragging.current || !splitRef.current) return;
      const rect = splitRef.current.getBoundingClientRect();
      const pct = ((e.clientY - rect.top) / rect.height) * 100;
      setEditorHeight(Math.min(80, Math.max(20, pct)));
    };
    const onUp = () => {
      dragging.current = false;
      window.removeEventListener("mousemove", onMove);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp, { once: true });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && selected) run();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [run, selected]);

  const operations = (
    schema && kind !== "saved"
      ? kind === "query"
        ? schema.queries
        : kind === "mutation"
          ? schema.mutations
          : schema.subscriptions
      : []
  ).filter((op) => op.name.toLowerCase().includes(filter.toLowerCase()));

  const endpointSavedQueries = savedQueries.filter((q) => q.endpoint === endpoint);
  const filteredSavedQueries = endpointSavedQueries.filter(
    (q) =>
      q.label.toLowerCase().includes(filter.toLowerCase()) ||
      q.operationName.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        background: "var(--bg)",
        overflow: "hidden",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 0,
          borderBottom: "1px solid var(--border)",
          padding: "0 20px",
          height: 48,
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginRight: 24 }}>
          <Logo />
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: 13,
              fontWeight: 600,
              color: "var(--text)",
              letterSpacing: "0.02em",
            }}
          >
            GQL<span style={{ color: "var(--accent)" }}>play</span>
          </span>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            flex: 1,
            gap: 8,
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 4,
            padding: "0 12px",
            height: 34,
          }}
        >
          <span
            style={{
              fontFamily: "var(--mono)",
              fontSize: 11,
              color: "var(--accent)",
              fontWeight: 600,
              userSelect: "none",
            }}
          >
            POST
          </span>
          <input
            value={endpoint}
            onChange={(e) => setEndpoint(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && connect()}
            placeholder="https://your-api.com/graphql"
            spellCheck={false}
            style={{
              flex: 1,
              background: "none",
              border: "none",
              outline: "none",
              fontFamily: "var(--mono)",
              fontSize: 12,
              color: "var(--text)",
              caretColor: "var(--accent)",
            }}
          />
          <button
            onClick={() => setShowHeaders((v) => !v)}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              fontFamily: "var(--mono)",
              fontSize: 10,
              color: showHeaders ? "var(--accent)" : "var(--muted)",
              padding: "2px 6px",
              borderRadius: 2,
              letterSpacing: "0.05em",
              transition: "color 0.15s",
            }}
          >
            HEADERS
          </button>
        </div>

        <button
          onClick={connect}
          disabled={connecting}
          style={{
            marginLeft: 8,
            height: 34,
            padding: "0 18px",
            background: connecting ? "var(--surface2)" : "var(--accent)",
            border: "none",
            borderRadius: 4,
            cursor: connecting ? "default" : "pointer",
            fontFamily: "var(--mono)",
            fontSize: 12,
            fontWeight: 600,
            color: connecting ? "var(--muted)" : "#fff",
            letterSpacing: "0.05em",
            whiteSpace: "nowrap",
            transition: "background 0.15s",
          }}
        >
          {connecting ? <span className="pulse-accent">CONNECTING…</span> : "CONNECT"}
        </button>
      </header>

      {showHeaders && (
        <div
          style={{
            background: "var(--surface)",
            borderBottom: "1px solid var(--border)",
            padding: "8px 20px",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span
              style={{
                fontFamily: "var(--mono)",
                fontSize: 10,
                color: "var(--muted)",
                letterSpacing: "0.06em",
                textTransform: "uppercase",
              }}
            >
              Request Headers (JSON)
            </span>
          </div>
          <textarea
            value={headers}
            onChange={(e) => setHeaders(e.target.value)}
            rows={4}
            spellCheck={false}
            style={{
              width: "100%",
              background: "var(--surface2)",
              border: "1px solid var(--border)",
              borderRadius: 3,
              padding: "8px 12px",
              fontFamily: "var(--mono)",
              fontSize: 12,
              color: "var(--text)",
              outline: "none",
              resize: "vertical",
              caretColor: "var(--accent)",
            }}
          />
        </div>
      )}

      {connectError && (
        <div
          style={{
            padding: "8px 20px",
            background: "rgba(255,77,77,0.1)",
            borderBottom: "1px solid rgba(255,77,77,0.25)",
            flexShrink: 0,
            fontFamily: "var(--mono)",
            fontSize: 12,
            color: "var(--error)",
          }}
        >
          ✖ {connectError}
        </div>
      )}

      {!schema && !connecting && (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 20,
          }}
        >
          <div style={{ opacity: 0.18 }}>
            <Logo size={56} strokeWidth={28} />
          </div>
          <p
            style={{
              fontFamily: "var(--mono)",
              fontSize: 13,
              color: "var(--muted)",
              textAlign: "center",
              lineHeight: 1.7,
            }}
          >
            Enter a GraphQL endpoint and click <strong style={{ color: "var(--text)" }}>CONNECT</strong>
            <br />
            to introspect the schema and explore operations.
          </p>
          <p
            style={{
              fontFamily: "var(--mono)",
              fontSize: 11,
              color: "#333",
              textAlign: "center",
            }}
          >
            try: https://countries.trevorblades.com/
          </p>
        </div>
      )}

      {connecting && (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span
            className="pulse-accent"
            style={{ fontFamily: "var(--mono)", fontSize: 13, color: "var(--accent)" }}
          >
            Introspecting schema…
          </span>
        </div>
      )}

      {schema && (
        <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
          <aside
            style={{
              width: 260,
              flexShrink: 0,
              display: "flex",
              flexDirection: "column",
              borderRight: "1px solid var(--border)",
              background: "var(--surface)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                display: "flex",
                borderBottom: "1px solid var(--border)",
                flexShrink: 0,
              }}
            >
              {TABS.map((tab) => {
                const count =
                  tab === "query"
                    ? schema.queries.length
                    : tab === "mutation"
                      ? schema.mutations.length
                      : tab === "subscription"
                        ? schema.subscriptions.length
                        : endpointSavedQueries.length;
                return (
                  <button
                    key={tab}
                    className={`tab-btn${kind === tab ? ` active-${tab}` : ""}`}
                    onClick={() => {
                      setKind(tab);
                      setFilter("");
                    }}
                  >
                    {tab.slice(0, 3).toUpperCase()}
                    <span style={{ marginLeft: 4, opacity: 0.5, fontSize: 9 }}>{count}</span>
                  </button>
                );
              })}
            </div>

            <div
              style={{
                padding: "8px 10px",
                borderBottom: "1px solid var(--border)",
                flexShrink: 0,
              }}
            >
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={kind === "saved" ? "search saved…" : "filter…"}
                style={{
                  width: "100%",
                  background: "var(--surface2)",
                  border: "1px solid var(--border)",
                  borderRadius: 3,
                  padding: "5px 8px",
                  fontFamily: "var(--mono)",
                  fontSize: 11,
                  color: "var(--text)",
                  outline: "none",
                  caretColor: "var(--accent)",
                }}
              />
            </div>

            <div style={{ flex: 1, overflowY: "auto" }}>
              {kind === "saved" ? (
                <>
                  {filteredSavedQueries.length === 0 && (
                    <p
                      style={{
                        padding: "16px 12px",
                        fontFamily: "var(--mono)",
                        fontSize: 11,
                        color: "var(--muted)",
                      }}
                    >
                      {endpointSavedQueries.length === 0
                        ? "No saved queries for this endpoint yet."
                        : "No saved queries match."}
                    </p>
                  )}
                  {filteredSavedQueries.map((saved) => (
                    <div
                      key={saved.id}
                      className="op-item"
                      onClick={() => loadSavedQuery(saved)}
                      style={{
                        padding: "9px 8px 9px 14px",
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: "var(--mono)",
                          fontSize: 10,
                          fontWeight: 600,
                          color: colorForKind(saved.kind),
                          letterSpacing: "0.06em",
                          opacity: 0.7,
                          flexShrink: 0,
                        }}
                      >
                        {saved.kind === "query" ? "Q" : saved.kind === "mutation" ? "M" : "S"}
                      </span>
                      <span
                        style={{
                          fontFamily: "var(--mono)",
                          fontSize: 12,
                          color: "var(--text)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          flex: 1,
                        }}
                      >
                        {saved.label}
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSavedQuery(saved.id);
                        }}
                        title="Delete saved query"
                        style={{
                          background: "none",
                          border: "none",
                          cursor: "pointer",
                          color: "var(--muted)",
                          fontFamily: "var(--mono)",
                          fontSize: 11,
                          padding: "0 4px",
                          flexShrink: 0,
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  {operations.length === 0 && (
                    <p
                      style={{
                        padding: "16px 12px",
                        fontFamily: "var(--mono)",
                        fontSize: 11,
                        color: "var(--muted)",
                      }}
                    >
                      No operations found.
                    </p>
                  )}
                  {operations.map((op) => (
                    <div
                      key={op.name}
                      className={`op-item${
                        selected?.name === op.name && selected?.kind === op.kind ? " active" : ""
                      }`}
                      onClick={() => selectOperation(op)}
                      style={{ padding: "9px 12px 9px 14px" }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span
                          style={{
                            fontFamily: "var(--mono)",
                            fontSize: 10,
                            fontWeight: 600,
                            color: colorForKind(op.kind),
                            letterSpacing: "0.06em",
                            opacity: 0.7,
                            flexShrink: 0,
                          }}
                        >
                          {op.kind === "query" ? "Q" : op.kind === "mutation" ? "M" : "S"}
                        </span>
                        <span
                          style={{
                            fontFamily: "var(--mono)",
                            fontSize: 12,
                            color: op.isDeprecated ? "var(--muted)" : "var(--text)",
                            textDecoration: op.isDeprecated ? "line-through" : "none",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {op.name}
                        </span>
                      </div>
                      {op.description && (
                        <p
                          style={{
                            margin: "3px 0 0 16px",
                            fontFamily: "var(--sans)",
                            fontSize: 10,
                            color: "var(--muted)",
                            lineHeight: 1.4,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {op.description}
                        </p>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>

            <div
              style={{
                padding: "8px 12px",
                borderTop: "1px solid var(--border)",
                fontFamily: "var(--mono)",
                fontSize: 10,
                color: "var(--muted)",
                flexShrink: 0,
                lineHeight: 1.7,
              }}
            >
              <span style={{ color: "var(--query-color)" }}>{schema.queries.length}Q</span>
              {" · "}
              <span style={{ color: "var(--mutation-color)" }}>{schema.mutations.length}M</span>
              {" · "}
              <span style={{ color: "var(--sub-color)" }}>{schema.subscriptions.length}S</span>
              {" · "}
              <span>{endpoint.replace(/https?:\/\//, "").split("/")[0]}</span>
            </div>
          </aside>

          {selected ? (
            <div
              ref={splitRef}
              style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "0 16px",
                  height: 40,
                  flexShrink: 0,
                  borderBottom: "1px solid var(--border)",
                  background: "var(--surface2)",
                }}
              >
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: 11,
                    color: colorForKind(selected.kind),
                    fontWeight: 600,
                    letterSpacing: "0.06em",
                  }}
                >
                  {selected.kind.toUpperCase()}
                </span>
                <span
                  style={{
                    fontFamily: "var(--mono)",
                    fontSize: 13,
                    color: "var(--text)",
                    fontWeight: 500,
                  }}
                >
                  {selected.name}
                </span>
                <span
                  style={{ fontFamily: "var(--mono)", fontSize: 11, color: "var(--muted)" }}
                >
                  → {selected.returnType}
                </span>
                {selected.args.length > 0 && (
                  <span
                    style={{
                      fontFamily: "var(--mono)",
                      fontSize: 10,
                      color: "var(--muted)",
                      marginLeft: 4,
                    }}
                  >
                    ({selected.args.length} arg{selected.args.length === 1 ? "" : "s"})
                  </span>
                )}
                <div style={{ flex: 1 }} />
                <button
                  onClick={() => {
                    if (showSaveBar) return;
                    setSaveLabel(selected.name);
                    setShowSaveBar(true);
                  }}
                  disabled={showSaveBar}
                  title="Save this query"
                  style={{
                    height: 28,
                    padding: "0 10px",
                    background: "none",
                    border: "1px solid var(--border2)",
                    borderRadius: 3,
                    cursor: showSaveBar ? "default" : "pointer",
                    fontFamily: "var(--mono)",
                    fontSize: 11,
                    fontWeight: 600,
                    color: showSaveBar ? "var(--border2)" : "var(--muted)",
                    letterSpacing: "0.06em",
                  }}
                >
                  SAVE
                </button>
                <button
                  onClick={run}
                  disabled={running}
                  style={{
                    height: 28,
                    padding: "0 14px",
                    background: running ? "var(--surface)" : "var(--accent)",
                    border: "none",
                    borderRadius: 3,
                    cursor: running ? "default" : "pointer",
                    fontFamily: "var(--mono)",
                    fontSize: 11,
                    fontWeight: 600,
                    color: running ? "var(--muted)" : "#fff",
                    letterSpacing: "0.06em",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    transition: "background 0.15s",
                  }}
                >
                  {running ? (
                    <span className="pulse-accent">RUNNING…</span>
                  ) : (
                    <>
                      <span style={{ fontSize: 14 }}>▶</span> RUN
                    </>
                  )}
                </button>
                <span
                  style={{ fontFamily: "var(--mono)", fontSize: 10, color: "var(--muted)" }}
                >
                  ⌘↵
                </span>
              </div>

              {showSaveBar && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "6px 16px",
                    borderBottom: "1px solid var(--border)",
                    background: "var(--surface)",
                    flexShrink: 0,
                  }}
                >
                  <input
                    value={saveLabel}
                    onChange={(e) => setSaveLabel(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") confirmSaveQuery();
                      if (e.key === "Escape") setShowSaveBar(false);
                    }}
                    placeholder="Name for this saved query"
                    autoFocus
                    spellCheck={false}
                    style={{
                      flex: 1,
                      background: "var(--surface2)",
                      border: "1px solid var(--border)",
                      borderRadius: 3,
                      padding: "5px 8px",
                      fontFamily: "var(--mono)",
                      fontSize: 11,
                      color: "var(--text)",
                      outline: "none",
                      caretColor: "var(--accent)",
                    }}
                  />
                  <button
                    onClick={confirmSaveQuery}
                    style={{
                      background: "var(--accent)",
                      border: "none",
                      borderRadius: 3,
                      padding: "5px 10px",
                      cursor: "pointer",
                      fontFamily: "var(--mono)",
                      fontSize: 10,
                      fontWeight: 600,
                      color: "#fff",
                      letterSpacing: "0.05em",
                    }}
                  >
                    SAVE
                  </button>
                  <button
                    onClick={() => setShowSaveBar(false)}
                    style={{
                      background: "none",
                      border: "none",
                      cursor: "pointer",
                      fontFamily: "var(--mono)",
                      fontSize: 10,
                      color: "var(--muted)",
                      letterSpacing: "0.05em",
                    }}
                  >
                    CANCEL
                  </button>
                </div>
              )}

              <div style={{ height: `${editorHeight}%`, overflow: "hidden", position: "relative" }}>
                <div
                  style={{
                    position: "absolute",
                    top: 8,
                    right: 12,
                    zIndex: 1,
                    fontFamily: "var(--mono)",
                    fontSize: 10,
                    color: "var(--muted)",
                    pointerEvents: "none",
                    letterSpacing: "0.04em",
                  }}
                >
                  QUERY EDITOR
                </div>
                <textarea
                  className="gql-editor"
                  value={document}
                  onChange={(e) => setDocument(e.target.value)}
                  spellCheck={false}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                      e.preventDefault();
                      run();
                    }
                    if (e.key === "Tab") {
                      e.preventDefault();
                      const target = e.currentTarget;
                      const start = target.selectionStart;
                      setDocument(
                        document.slice(0, start) + "  " + document.slice(target.selectionEnd),
                      );
                      requestAnimationFrame(() => {
                        target.selectionStart = target.selectionEnd = start + 2;
                      });
                    }
                  }}
                />
              </div>

              <div
                className="panel-divider"
                onMouseDown={startDrag}
                style={{
                  height: 5,
                  flexShrink: 0,
                  background: "var(--border)",
                  borderTop: "1px solid var(--border2)",
                  borderBottom: "1px solid var(--border2)",
                  position: "relative",
                }}
              >
                <div
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "50%",
                    transform: "translate(-50%,-50%)",
                    width: 32,
                    height: 3,
                    borderRadius: 2,
                    background: "var(--border2)",
                  }}
                />
              </div>

              <div
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                  minHeight: 0,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    borderBottom: "1px solid var(--border)",
                    background: "var(--surface)",
                    flexShrink: 0,
                    padding: "0 8px",
                  }}
                >
                  {RESULT_TABS.map((tab) => (
                    <button
                      key={tab}
                      onClick={() => setResultTab(tab)}
                      style={{
                        padding: "7px 12px",
                        background: "none",
                        border: "none",
                        cursor: "pointer",
                        fontFamily: "var(--mono)",
                        fontSize: 10,
                        letterSpacing: "0.05em",
                        textTransform: "uppercase",
                        color: resultTab === tab ? "var(--text)" : "var(--muted)",
                        borderBottom:
                          resultTab === tab ? "2px solid var(--accent)" : "2px solid transparent",
                        transition: "color 0.15s, border-color 0.15s",
                      }}
                    >
                      {tab}
                    </button>
                  ))}
                  <div style={{ flex: 1 }} />
                  {elapsed !== null && (
                    <span
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 10,
                        color: runError ? "var(--error)" : "var(--success)",
                        marginRight: 12,
                      }}
                    >
                      {runError ? "✖" : "✔"} {elapsed}ms
                    </span>
                  )}
                </div>

                {resultTab === "response" && (
                  <div style={{ flex: 1, overflowY: "auto", background: "var(--surface2)" }}>
                    {running && (
                      <p
                        className="pulse-accent response-view"
                        style={{ color: "var(--accent)", paddingTop: 20 }}
                      >
                        Executing…
                      </p>
                    )}
                    {runError && !running && (
                      <p className="response-view" style={{ color: "var(--error)" }}>
                        ✖ {runError}
                      </p>
                    )}
                    {response && !running && (
                      <pre
                        className="response-view"
                        dangerouslySetInnerHTML={{ __html: highlightJson(response) }}
                      />
                    )}
                    {!response && !running && !runError && (
                      <p
                        className="response-view"
                        style={{ color: "var(--muted)", paddingTop: 20 }}
                      >
                        Run the query to see the response here.
                      </p>
                    )}
                  </div>
                )}

                {resultTab === "variables" && (
                  <div style={{ flex: 1, overflow: "hidden" }}>
                    <textarea
                      className="gql-editor"
                      value={variables}
                      onChange={(e) => setVariables(e.target.value)}
                      placeholder="{}"
                      spellCheck={false}
                      style={{ background: "var(--surface2)", height: "100%" }}
                    />
                  </div>
                )}

                {resultTab === "headers" && (
                  <div style={{ flex: 1, overflow: "hidden" }}>
                    <textarea
                      className="gql-editor"
                      value={headers}
                      onChange={(e) => setHeaders(e.target.value)}
                      spellCheck={false}
                      style={{ background: "var(--surface2)", height: "100%" }}
                    />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div
              style={{
                flex: 1,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <p
                style={{
                  fontFamily: "var(--mono)",
                  fontSize: 12,
                  color: "var(--muted)",
                  textAlign: "center",
                  lineHeight: 1.8,
                }}
              >
                ← Select an operation to begin
                <br />
                <span style={{ fontSize: 10, opacity: 0.5 }}>Ctrl+Enter to execute</span>
              </p>
            </div>
          )}

          {selected && selected.args.length > 0 && (
            <aside
              style={{
                width: 220,
                flexShrink: 0,
                borderLeft: "1px solid var(--border)",
                background: "var(--surface)",
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <div
                style={{
                  padding: "8px 12px",
                  borderBottom: "1px solid var(--border)",
                  fontFamily: "var(--mono)",
                  fontSize: 10,
                  color: "var(--muted)",
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  flexShrink: 0,
                }}
              >
                Arguments
              </div>
              {selected.args.map((arg) => (
                <div
                  key={arg.name}
                  style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "baseline",
                      gap: 6,
                      flexWrap: "wrap",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 11,
                        color: "var(--text)",
                        fontWeight: 500,
                      }}
                    >
                      {arg.name}
                    </span>
                    <span
                      style={{
                        fontFamily: "var(--mono)",
                        fontSize: 10,
                        color: colorForKind(selected.kind),
                        opacity: 0.8,
                      }}
                    >
                      {arg.type}
                    </span>
                  </div>
                  {arg.description && (
                    <p
                      style={{
                        margin: "4px 0 0",
                        fontFamily: "var(--sans)",
                        fontSize: 10,
                        color: "var(--muted)",
                        lineHeight: 1.5,
                      }}
                    >
                      {arg.description}
                    </p>
                  )}
                  {arg.defaultValue && (
                    <p
                      style={{
                        margin: "2px 0 0",
                        fontFamily: "var(--mono)",
                        fontSize: 10,
                        color: "var(--muted)",
                      }}
                    >
                      default: {arg.defaultValue}
                    </p>
                  )}
                </div>
              ))}
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
