import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, report, totals } from "./convex-usage.mjs";

// One API row: [team, name, project, calls, writeBytes, readBytes, ..., deploymentType at 12].
const row = (name, calls, reads, type = "prod") => ["1", name, "2", String(calls), "0.0", String(reads), "0", "0", "0", "0", "0", "0", type];
const week = (rows) => Array.from({ length: 7 }, () => totals(rows));

test("totals keeps prod only and adds up a function's rows", () => {
  const day = totals([row("a.js:f", 10, 5e9), row("a.js:f", 5, 1e9), row("a.js:f", 99, 99e9, "dev")]);
  assert.deepEqual(day.get("a.js:f"), { calls: 15, reads: 6e9, writes: 0 });
});

test("flags reads that rose more than half, but not small or modest rises", () => {
  const baseline = week([row("big.js:f", 1000, 2e9), row("steady.js:f", 1000, 2e9), row("tiny.js:f", 10, 1e6)]);
  const day = totals([row("big.js:f", 1000, 3.5e9), row("steady.js:f", 1000, 2.9e9), row("tiny.js:f", 10, 1e8)]);
  const { rose } = compare(day, baseline);
  assert.deepEqual(rose.map((r) => [r.name, r.why]), [["big.js:f", ["reads"]]]);
});

test("flags calls that rose more than half", () => {
  const { rose } = compare(totals([row("api.js:f", 90_000, 0)]), week([row("api.js:f", 50_000, 0)]));
  assert.deepEqual(rose[0].why, ["calls"]);
});

test("flags a function new to the top 10, with no baseline counted as zero", () => {
  const regulars = Array.from({ length: 10 }, (_, i) => row(`r${i}.js:f`, 100, (20 - i) * 1e9));
  const day = totals([...regulars.slice(0, 9), row("new.js:f", 100, 12.5e9)]);
  const { top, rose } = compare(day, week(regulars));
  assert.equal(top[8].name, "new.js:f");
  assert.deepEqual(rose.map((r) => [r.name, r.why]), [["new.js:f", ["reads", "new in top 10"]]]);
});

test("the median ignores one heavy day in the week", () => {
  const baseline = [...week([row("a.js:f", 100, 1e9)]).slice(0, 6), totals([row("a.js:f", 100, 50e9)])];
  assert.equal(compare(totals([row("a.js:f", 100, 1.2e9)]), baseline).rose.length, 0);
});

test("report prints the table, the cost and what rose", () => {
  const text = report("2026-12-19", compare(totals([row("a.js:f", 1234, 5e9)]), week([row("a.js:f", 1234, 2e9)])));
  assert.match(text, /5\.00 GB of database reads, which costs \$1\.00 at/);
  assert.match(text, /\| ⚠️ a\.js:f \| 1,234 \| 5\.00 \| \+150% \|/);
  assert.match(text, /- a\.js:f: reads 2\.00 → 5\.00 GB/);
});
