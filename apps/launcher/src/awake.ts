import { useRef, useSyncExternalStore } from "react";
import { native } from "./native";

/**
 * How long the window stays out of sight (minimised, in the tray) before the account's live queries close. Convex
 * runs a live query again, and bills it again, each time what it read changes, though nobody sees the answers
 * meanwhile. A quick look elsewhere keeps them open, so coming back doesn't ask them all again.
 */
export const AWAY_FOR = 5 * 60 * 1000;

/** How often the window is looked at between the events that say it changed: a hide can come without one. */
const LOOK_EVERY = 30_000;

/**
 * Tells `onChange` false once `isAway` has said so for `after`, and true as soon as it doesn't. `listen` calls its
 * argument whenever the answer may have changed.
 */
export function watchAwake(
  isAway: () => boolean | Promise<boolean>,
  listen: (check: () => void) => () => void,
  onChange: (awake: boolean) => void,
  after = AWAY_FOR,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  let stopped = false;
  const check = () => {
    const n = ++asked;
    void Promise.resolve()
      .then(isAway)
      .catch(() => false)
      .then((away) => {
        // Only the latest answer counts.
        if (stopped || n !== asked) return;
        if (!away) {
          clearTimeout(timer);
          timer = undefined;
          onChange(true);
        } else if (timer === undefined) timer = setTimeout(() => onChange(false), after);
      });
  };
  const unlisten = listen(check);
  check();
  return () => {
    stopped = true;
    clearTimeout(timer);
    unlisten();
  };
}

/** WebView2 doesn't tell the page when its window goes to the tray or is minimised, so the window is asked too. */
const away = async () => document.visibilityState !== "visible" || !(await native.windowShown());

function listenForSight(check: () => void) {
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
  window.addEventListener("blur", check);
  const every = setInterval(check, LOOK_EVERY);
  return () => {
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("focus", check);
    window.removeEventListener("blur", check);
    clearInterval(every);
  };
}

/**
 * One watch shared by every query that closes while the window is away, running while any of them is open. Its
 * answer outlives it, so a query mounted while the window is away stays closed rather than opening for five minutes.
 */
export function shareAwake(watch: (onChange: (awake: boolean) => void) => () => void) {
  let awake = true;
  let stop: (() => void) | undefined;
  const told = new Set<() => void>();
  return {
    get: () => awake,
    subscribe(onChange: () => void) {
      told.add(onChange);
      stop ??= watch((next) => {
        if (next === awake) return;
        awake = next;
        for (const tell of [...told]) tell();
      });
      return () => {
        told.delete(onChange);
        if (told.size) return;
        stop?.();
        stop = undefined;
      };
    },
  };
}

const shared = shareAwake((onChange) => watchAwake(away, listenForSight, onChange));

/** Whether the window is in sight, or was a moment ago: live queries are open only while it is. */
export const useAwake = (): boolean => useSyncExternalStore(shared.subscribe, shared.get);

/**
 * A live query's last answer, kept while it's closed (the window away) and while it opens again, so the account
 * doesn't read as empty meanwhile (the library sync would take that as every app removed). Dropped on signing out.
 */
export function useKept<T>(value: T | undefined, signedIn: boolean): T | undefined {
  const last = useRef<T | undefined>(undefined);
  last.current = keep(last.current, value, signedIn);
  return last.current;
}

export const keep = <T>(last: T | undefined, value: T | undefined, signedIn: boolean): T | undefined =>
  !signedIn ? undefined : value === undefined ? last : value;
