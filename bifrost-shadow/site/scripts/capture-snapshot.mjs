#!/usr/bin/env node
// Saves a backend's shadow data as the live console's recorded run
// (public/recorded/snapshot.json), so the console can show it with Live data off.
//
//   node scripts/capture-snapshot.mjs                      # local front door, http://localhost:10000
//   node scripts/capture-snapshot.mjs https://relayproof.pallabdas.me
//
// It only reads: GET /api/shadow/summary, /rollouts, /records and /export.
// Against the hosted demo, any /api/shadow call counts as someone watching the
// console, which starts paid background traffic for a few minutes unless the
// day's request cap is already used up. Capture from a local backend when you can.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "http://localhost:10000").replace(/\/+$/, "");
const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "recorded", "snapshot.json");

async function get(path, kind = "json") {
  const res = await fetch(`${base}${path}`, { headers: { Accept: kind === "json" ? "application/json" : "text/csv" } });
  if (!res.ok) throw new Error(`GET ${path}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return kind === "json" ? res.json() : res.text();
}

const [summary, rollouts, page, fails, errors, scorecardsCsv, recordsCsv] = await Promise.all([
  get("/api/shadow/summary"),
  get("/api/shadow/rollouts"),
  get("/api/shadow/records?limit=500"),
  get("/api/shadow/records?outcome=fail&limit=500"),
  get("/api/shadow/records?outcome=error&limit=500"),
  get("/api/shadow/export?format=csv&kind=scorecards", "text"),
  get("/api/shadow/export?format=csv&kind=records", "text"),
]);

if (!summary.pairs?.length || !page.records?.length) {
  throw new Error(`${base} has no comparisons yet; send it some traffic first`);
}

// The newest 500, as the console loads them, plus every disagreement and
// candidate error, so "View N disagreements" lists all N. Newest first.
const byId = new Map(page.records.map((r) => [r.id, r]));
for (const r of [...fails.records, ...errors.records]) byId.set(r.id, r);
const records = [...byId.values()].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

let upstream;
try {
  upstream = (await get("/api/demo/status")).upstream;
} catch {
  // Not a demo front door: a gateway of your own.
}

const snapshot = {
  captured_at: new Date().toISOString(),
  upstream,
  summary,
  rollouts,
  records,
  newest_kept: page.records.length,
  records_total: page.total,
  scorecards_csv: scorecardsCsv,
  records_csv: recordsCsv,
};

await mkdir(dirname(out), { recursive: true });
await writeFile(out, JSON.stringify(snapshot));

const verdicts = summary.pairs.map((p) => `${p.candidate.model} ${p.verdict}`).join(", ");
const extra = records.length - page.records.length;
console.log(
  `saved the newest ${page.records.length} of ${page.total} comparisons${extra ? ` and ${extra} older disagreements or errors` : ""} from ${base} (${verdicts})`,
);
console.log(`check the prompts for private text before you commit ${out}`);
