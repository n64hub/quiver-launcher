import { useEffect, useRef, useState } from "react";

/**
 * How long the window stays out of sight (minimised, in the tray, a game over it) before the account's live
 * queries close. Convex runs a live query again, and bills it again, each time what it read changes; nobody sees the
 * answers meanwhile. A quick look elsewhere keeps them open, so coming back doesn't ask them all again.
 */
export const AWAY_FOR = 5 * 60 * 1000;

type Visibility = Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;

/** Tells `onChange` false once the page has been hidden for `after`, and true as soon as it's shown again. */
export function watchAwake(doc: Visibility, onChange: (awake: boolean) => void, after = AWAY_FOR): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    clearTimeout(timer);
    timer = undefined;
    if (doc.visibilityState === "visible") onChange(true);
    else timer = setTimeout(() => onChange(false), after);
  };
  check();
  doc.addEventListener("visibilitychange", check);
  return () => {
    clearTimeout(timer);
    doc.removeEventListener("visibilitychange", check);
  };
}

/** Whether the window is in sight, or was a moment ago: live queries are open only while it is. */
export function useAwake(): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => watchAwake(document, setAwake), []);
  return awake;
}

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
