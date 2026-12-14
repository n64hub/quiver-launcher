import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AWAY_FOR, keep, watchAwake } from "./awake";

vi.mock("./native", () => ({ native: {} }));

/** A window that's in sight or not, telling the watcher when it changes. */
function windowLike(away = false) {
  let check = () => {};
  const w = {
    away,
    listening: false,
    isAway: () => Promise.resolve(w.away),
    listen: (f: () => void) => {
      check = f;
      w.listening = true;
      return () => void (w.listening = false);
    },
    async set(next: boolean) {
      w.away = next;
      check();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
  return w;
}

describe("the account's live queries while the window is away", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("close once the window has been away for five minutes, and open as soon as it's back", async () => {
    const w = windowLike();
    const seen: boolean[] = [];
    watchAwake(w.isAway, w.listen, (awake) => seen.push(awake));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen).toEqual([true]);
    await w.set(true);
    await vi.advanceTimersByTimeAsync(AWAY_FOR - 1);
    expect(seen).toEqual([true]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([true, false]);
    await w.set(false);
    expect(seen).toEqual([true, false, true]);
  });

  it("stay open through a quick look elsewhere, and a hide noticed again doesn't start the wait over", async () => {
    const w = windowLike();
    const seen: boolean[] = [];
    watchAwake(w.isAway, w.listen, (awake) => seen.push(awake));
    await w.set(true);
    await vi.advanceTimersByTimeAsync(AWAY_FOR / 2);
    await w.set(false);
    await w.set(true);
    // Five minutes from this hide, however often it's noticed meanwhile.
    await vi.advanceTimersByTimeAsync(AWAY_FOR / 2);
    await w.set(true);
    await vi.advanceTimersByTimeAsync(AWAY_FOR / 2 - 1);
    expect(seen).not.toContain(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.at(-1)).toBe(false);
  });

  it("close five minutes after a launch that starts in the tray", async () => {
    const w = windowLike(true);
    const seen: boolean[] = [];
    watchAwake(w.isAway, w.listen, (awake) => seen.push(awake));
    await vi.advanceTimersByTimeAsync(AWAY_FOR);
    expect(seen).toEqual([false]);
  });

  it("take only the latest answer when the window is asked twice at once", async () => {
    const seen: boolean[] = [];
    const answers = [new Promise<boolean>((r) => setTimeout(() => r(true), 50)), Promise.resolve(false)];
    let check = () => {};
    watchAwake(() => answers.shift()!, (f) => ((check = f), () => {}), (awake) => seen.push(awake));
    check();
    await vi.advanceTimersByTimeAsync(AWAY_FOR + 50);
    expect(seen).toEqual([true]);
  });

  it("count a window that can't be asked as in sight", async () => {
    const seen: boolean[] = [];
    watchAwake(() => Promise.reject(new Error("no window")), () => () => {}, (awake) => seen.push(awake));
    await vi.advanceTimersByTimeAsync(AWAY_FOR);
    expect(seen).toEqual([true]);
  });

  it("stop watching when the account goes", async () => {
    const w = windowLike();
    const seen: boolean[] = [];
    const stop = watchAwake(w.isAway, w.listen, (awake) => seen.push(awake));
    await vi.advanceTimersByTimeAsync(0);
    await w.set(true);
    stop();
    await vi.advanceTimersByTimeAsync(AWAY_FOR);
    expect(seen).toEqual([true]);
    expect(w.listening).toBe(false);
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
