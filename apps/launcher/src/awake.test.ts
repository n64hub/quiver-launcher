import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AWAY_FOR, keep, watchAwake } from "./awake";

function page(state: DocumentVisibilityState = "visible") {
  const listeners = new Set<() => void>();
  return {
    visibilityState: state,
    addEventListener: (_: string, f: () => void) => void listeners.add(f),
    removeEventListener: (_: string, f: () => void) => void listeners.delete(f),
    set(next: DocumentVisibilityState) {
      this.visibilityState = next;
      for (const f of listeners) f();
    },
    listeners,
  };
}

describe("the account's live queries while the window is away", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("close once the window has been hidden for five minutes, and open as soon as it's shown", () => {
    const doc = page();
    const seen: boolean[] = [];
    watchAwake(doc as never, (awake) => seen.push(awake));
    expect(seen).toEqual([true]);
    doc.set("hidden");
    vi.advanceTimersByTime(AWAY_FOR - 1);
    expect(seen).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(seen).toEqual([true, false]);
    doc.set("visible");
    expect(seen).toEqual([true, false, true]);
  });

  it("stay open through a quick look elsewhere", () => {
    const doc = page();
    const seen: boolean[] = [];
    watchAwake(doc as never, (awake) => seen.push(awake));
    doc.set("hidden");
    vi.advanceTimersByTime(AWAY_FOR / 2);
    doc.set("visible");
    doc.set("hidden");
    vi.advanceTimersByTime(AWAY_FOR - 1);
    expect(seen).not.toContain(false);
  });

  it("close five minutes after a launch that starts hidden (in the tray)", () => {
    const seen: boolean[] = [];
    watchAwake(page("hidden") as never, (awake) => seen.push(awake));
    vi.advanceTimersByTime(AWAY_FOR);
    expect(seen).toEqual([false]);
  });

  it("stop watching when the account goes", () => {
    const doc = page();
    const seen: boolean[] = [];
    const stop = watchAwake(doc as never, (awake) => seen.push(awake));
    doc.set("hidden");
    stop();
    vi.advanceTimersByTime(AWAY_FOR);
    expect(seen).toEqual([true]);
    expect(doc.listeners.size).toBe(0);
  });
});

describe("a closed live query's last answer", () => {
  it("stays while the query is closed or opening again, so the library doesn't read as emptied", () => {
    const items = [{ id: "a" }];
    expect(keep(items, undefined, true)).toBe(items);
    expect(keep(undefined, items, true)).toBe(items);
  });

  it("gives way to a new answer, a null one included", () => {
    expect(keep([1], [2], true)).toEqual([2]);
    expect(keep<{ id: string } | null>({ id: "me" }, null, true)).toBeNull();
  });

  it("goes on signing out", () => {
    expect(keep([1], undefined, false)).toBeUndefined();
  });
});
