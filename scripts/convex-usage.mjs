// quiverlauncher.com's daily Convex usage, per function, with what rose.
//
//   node scripts/convex-usage.mjs [--day YYYY-MM-DD]
//
// Prints a markdown report for one UTC day (yesterday by default): the top 10 functions by
// database read bytes, and each function whose reads or calls rose by more than half against
// its median over the 7 days before, or that is new to the top 10. Database bandwidth is most of
// the bill, so reads lead.
//
// The numbers come from the Convex dashboard's own usage API, the one its Usage page draws from.
// It takes a person's Convex login: the CLI's `accessToken` from `~/.convex/config.json` (made by
// `npx convex login`), or CONVEX_DASHBOARD_TOKEN when set. That token can deploy and read all prod
// data, so it stays where it is: this script only reads it and sends it to api.convex.dev.
// The query id is the dashboard's per-function usage query (get-convex/convex-backend,
// npm-packages/dashboard/src/hooks/usageMetrics.ts). Rows: [1] name, [3] calls,
// [4] database write bytes, [5] database read bytes, [12] deployment type.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const TEAM = "557786";
const PROJECT = "3046147";
const QUERY = "76c86baa-418e-4d7f-ac21-46f397030595";
const READ_PRICE_PER_GB = 0.2;

const TOP = 10;
const BASELINE_DAYS = 7;
const RISE = 1.5;
// A rise only counts when it is worth noticing: 0.25 GB of reads is 5 cents a day, and below
// 20,000 calls a doubling is noise from a handful of players.
const MIN_READ_RISE = 0.25e9;
const MIN_CALL_RISE = 20_000;

/** Totals per function for one day's rows, prod only. */
export function totals(rows) {
  const byName = new Map();
  for (const row of rows) {
    if (row[12] !== "prod") continue;
    const t = byName.get(row[1]) ?? { calls: 0, reads: 0, writes: 0 };
    t.calls += Number(row[3]);
    t.writes += Number(row[4]);
    t.reads += Number(row[5]);
    byName.set(row[1], t);
  }
  return byName;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function topNames(day) {
  return [...day.entries()]
    .sort((a, b) => b[1].reads - a[1].reads)
    .slice(0, TOP)
    .map(([name]) => name);
}

/**
 * Compares `day` (a Map from totals) with `baseline` (the days before it, each a Map).
 * A function missing from a baseline day counts as 0 that day: the API lists every function
 * that ran.
 */
export function compare(day, baseline) {
  const earlierTop = new Set(baseline.flatMap(topNames));
  const base = (name, key) => median(baseline.map((d) => d.get(name)?.[key] ?? 0));
  const rows = [...day.entries()].map(([name, t]) => {
    const reads = base(name, "reads");
    const calls = base(name, "calls");
    const why = [];
    if (t.reads > reads * RISE && t.reads - reads >= MIN_READ_RISE) why.push("reads");
    if (t.calls > calls * RISE && t.calls - calls >= MIN_CALL_RISE) why.push("calls");
    return { name, ...t, baseReads: reads, baseCalls: calls, why };
  });
  rows.sort((a, b) => b.reads - a.reads);
  rows.forEach((row, i) => {
    if (i < TOP && baseline.length && !earlierTop.has(row.name)) row.why.push("new in top 10");
  });
  return {
    top: rows.slice(0, TOP),
    rose: rows.filter((row) => row.why.length),
    reads: rows.reduce((sum, row) => sum + row.reads, 0),
  };
}

const gb = (bytes) => (bytes / 1e9).toFixed(2);
const count = (n) => Math.round(n).toLocaleString("en-US");
const change = (now, before) => (before ? `${now >= before ? "+" : ""}${Math.round((now / before - 1) * 100)}%` : "new");

export function report(date, { top, rose, reads }) {
  const lines = [
    `Convex usage on ${date} (UTC), prod: ${gb(reads)} GB of database reads, which costs $${(reads / 1e9 * READ_PRICE_PER_GB).toFixed(2)} at $0.20/GB once the plan's 50 GB a month are used up.`,
    "",
    "| Function | Calls | Read GB | vs 7d |",
    "|---|--:|--:|--:|",
    ...top.map((r) => `| ${r.why.length ? "⚠️ " : ""}${r.name} | ${count(r.calls)} | ${gb(r.reads)} | ${change(r.reads, r.baseReads)} |`),
    "",
  ];
  if (!rose.length) {
    lines.push("Nothing rose more than half against its 7-day median.");
  } else {
    lines.push("Rose against the 7-day median:");
    for (const r of rose) {
      const parts = r.why.map((why) =>
        why === "reads" ? `reads ${gb(r.baseReads)} → ${gb(r.reads)} GB` : why === "calls" ? `calls ${count(r.baseCalls)} → ${count(r.calls)}` : why,
      );
      lines.push(`- ${r.name}: ${parts.join(", ")}`);
    }
  }
  return lines.join("\n");
}

function token() {
  if (process.env.CONVEX_DASHBOARD_TOKEN) return process.env.CONVEX_DASHBOARD_TOKEN;
  return JSON.parse(readFileSync(join(homedir(), ".convex", "config.json"), "utf8")).accessToken;
}

async function fetchDay(date, auth) {
  const params = new URLSearchParams({
    queryId: QUERY,
    from: date,
    to: date,
    projectId: PROJECT,
    componentPath: "-root-component-",
    topN: "50",
  });
  const res = await fetch(`https://api.convex.dev/api/dashboard/teams/${TEAM}/usage/query?${params}`, {
    // Without the dashboard's Origin the API answers 400.
    headers: { Authorization: `Bearer ${auth}`, Origin: "https://dashboard.convex.dev" },
  });
  if (!res.ok) throw new Error(`Convex usage for ${date}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  return totals(await res.json());
}

const dayBefore = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  const at = process.argv.indexOf("--day");
  const date = at > 0 ? process.argv[at + 1] : dayBefore(new Date().toISOString().slice(0, 10), 1);
  const auth = token();
  const days = await Promise.all(
    Array.from({ length: BASELINE_DAYS + 1 }, (_, n) => fetchDay(dayBefore(date, n), auth)),
  );
  console.log(report(date, compare(days[0], days.slice(1))));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
