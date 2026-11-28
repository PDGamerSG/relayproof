/**
 * The recorded run: a saved copy of the hosted demo's shadow data
 * (public/recorded/snapshot.json, made by scripts/capture-snapshot.mjs).
 *
 * With Live data off, the console reads this file instead of a backend. The
 * normal ShadowClient is used with a fetch that answers the read-only
 * /api/shadow/* routes from the file, so every tab works unchanged and nothing
 * calls the hosted demo. Calls that would change a gateway are refused.
 */
import { modelId, type Connection } from "./backend";
import { ShadowClient, type Rollouts, type ShadowRecord, type Summary } from "./shadowClient";

export interface Snapshot {
  captured_at: string;
  /** "anthropic" for the hosted demo on real Claude models. */
  upstream?: string;
  summary: Summary;
  rollouts: Rollouts;
  /** Newest first, as GET /api/shadow/records returns them: the newest few hundred plus every older disagreement and error. */
  records: ShadowRecord[];
  /** How many of the newest comparisons were kept. */
  newest_kept: number;
  /** How many comparisons the gateway held when the snapshot was taken. */
  records_total: number;
  scorecards_csv: string;
  records_csv: string;
}

export const READ_ONLY = "This is a recorded run. Turn Live data on to change a gateway.";

// Relative to the page, like the build's other assets (vite base "./").
const SNAPSHOT_URL = "recorded/snapshot.json";

let loading: Promise<Snapshot> | undefined;

/** Loads the snapshot once; a failed load is retried on the next call. */
export function loadSnapshot(): Promise<Snapshot> {
  loading ??= fetch(SNAPSHOT_URL, { headers: { Accept: "application/json" } })
    .then((res) => {
      if (!res.ok) throw new Error(`The recorded run could not be loaded (HTTP ${res.status}).`);
      return res.json() as Promise<Snapshot>;
    })
    .catch((err: unknown) => {
      loading = undefined;
      throw err;
    });
  return loading;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const refuse = (status: number, message: string) => json(status, { error: { message } });

/** GET /api/shadow/records, filtered and paged like the plugin's store. */
function listRecords(snap: Snapshot, q: URLSearchParams) {
  const experiment = q.get("experiment") ?? "";
  const candidate = q.get("candidate") ?? "";
  const outcome = q.get("outcome") ?? "";
  const matched = snap.records.filter((r) => {
    if (experiment && r.experiment !== experiment) return false;
    if (candidate && modelId(r.candidate) !== candidate) return false;
    if (outcome === "pass") return !r.candidate_error && r.pass;
    if (outcome === "fail") return !r.candidate_error && !r.pass;
    if (outcome === "error") return Boolean(r.candidate_error);
    return true;
  });
  const offset = Math.max(0, Number(q.get("offset")) || 0);
  const limit = Math.min(500, Math.max(1, Number(q.get("limit")) || 50));
  return { records: matched.slice(offset, offset + limit), total: matched.length };
}

const recordedFetch: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
  if ((init?.method ?? "GET").toUpperCase() !== "GET") return refuse(409, READ_ONLY);
  let snap: Snapshot;
  try {
    snap = await loadSnapshot();
  } catch (err) {
    return refuse(503, err instanceof Error ? err.message : String(err));
  }
  const path = url.pathname.replace(/^.*\/api\/shadow/, "");
  const q = url.searchParams;
  if (path === "/summary") return json(200, snap.summary);
  if (path === "/rollouts") return json(200, snap.rollouts);
  if (path === "/records") return json(200, listRecords(snap, q));
  if (path.startsWith("/records/")) {
    const id = decodeURIComponent(path.slice("/records/".length));
    const rec = snap.records.find((r) => r.id === id);
    return rec ? json(200, rec) : refuse(404, "That comparison is not in the recorded run.");
  }
  if (path === "/export") {
    if (q.get("format") === "csv") {
      const text = q.get("kind") === "records" ? snap.records_csv : snap.scorecards_csv;
      return new Response(text, { status: 200, headers: { "Content-Type": "text/csv" } });
    }
    return json(200, { exported_at: snap.captured_at, summary: snap.summary, records: snap.records, rollouts: snap.rollouts });
  }
  return refuse(404, "The recorded run has no data for this view.");
};

export function recordedConnection(): Connection {
  return { mode: "recorded", label: "recorded run", base: "", client: new ShadowClient({ baseUrl: "", fetch: recordedFetch }) };
}

/** "28 Nov, 14:38": when the snapshot was taken, in the viewer's time zone. */
export function capturedLabel(iso: string): string {
  return new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
