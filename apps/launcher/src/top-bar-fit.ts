/**
 * The top bar compacts as what's in it needs: how much room it takes depends on the language, the player's name and
 * which buttons are enabled, so it's measured rather than guessed at a fixed width.
 *
 * Progression:
 *   0 — Full spacious bar (8px gaps, brand label, action & page names, counts, dividers)
 *   1 — Tighter rhythm (4px gaps, tighter nav padding, hide LAUNCHER sub-label; all button/page names stay)
 *   2 — Hide brand wordmark, action button names, and account name (page names stay)
 *   3 — Compact icon bar (hide page names & tab counts, 32px icons, tighter window controls)
 *   Overflow (`data-has-overflow`) — Fold excess buttons cleanly into the More (`···`) menu in priority order so the
 *     bar never collides with window controls or forces horizontal scrolling.
 *   Extreme fallback (`data-overflows`) — Only if even after folding every foldable button the bar still exceeds its
 *     container (e.g. an ultra-narrow window); window controls stay pinned in the corner over an opaque surface.
 */
import { useLayoutEffect, useRef, type RefObject } from "react";

const LEVELS = 3;

export type OverflowCandidate = {
  id: string;
  tier: number;
  order: number;
};

/**
 * Fold order for top bar items when space runs out at the tightest compact level:
 * lower tiers fold first (1: utility actions, 2: account, 3: inactive pages, 4: active/busy pages),
 * and within the same tier rightmost items fold first so remaining buttons peel cleanly into the More (`···`) menu.
 */
export function sortFoldCandidates<T extends OverflowCandidate>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.tier - b.tier || b.order - a.order);
}

/** True when a wrapping narrow/phone top bar pushed any non-nav control (including window controls) onto a second row. */
function rowWrapped(bar: HTMLElement): boolean {
  if (getComputedStyle(bar).flexWrap !== "wrap") return false;
  let firstCenterY: number | null = null;
  for (const child of bar.children) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "NAV" || child.classList.contains("topbar-slider")) continue;
    const rect = child.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    const centerY = (rect.top + rect.bottom) / 2;
    if (firstCenterY === null) firstCenterY = centerY;
    else if (Math.abs(centerY - firstCenterY) > 16) return true;
  }
  return false;
}

export type TopBarOverflow = {
  ids: string[];
  badges: Record<string, number>;
  busy: boolean;
};

/**
 * `keep`: no less compact than it is. While a controller's in use (top-bar-look.ts), the shoulder buttons going from page
 * to page change its buttons (the library's own on Library), and the bar's parts changing size with them moved its pages
 * about as they changed; only the window's size lets it loosen again then.
 */
function fit(bar: HTMLElement, keep = false): TopBarOverflow {
  const room = bar.parentElement?.clientWidth;
  // A window still hidden has no width to fit.
  if (!room) return { ids: [], badges: {}, busy: false };

  const items = [...bar.querySelectorAll<HTMLElement>(":scope > [data-topbar-item]")];
  // Clear previous overflow state before measuring from scratch.
  for (const el of items) el.removeAttribute("data-topbar-overflow");
  delete bar.dataset.hasOverflow;
  delete bar.dataset.overflows;

  const fits = () => Math.max(bar.offsetWidth, bar.scrollWidth) <= room + 0.5 && !rowWrapped(bar);

  // From the top each time, so a bar with room again goes back: each step is laid out and measured before anything paints.
  const from = keep ? Number(bar.dataset.compact ?? 0) : 0;
  if (!from) delete bar.dataset.compact;
  for (let level = from + 1; level <= LEVELS && !fits(); level++) bar.dataset.compact = String(level);

  const overflowed = new Set<string>();
  if (!fits() && items.length > 0) {
    bar.dataset.hasOverflow = "";
    const candidates = sortFoldCandidates(
      items.map((el, order) => {
        const baseTier = Number(el.dataset.topbarTier ?? 1);
        const busyOrCurrent = el.getAttribute("aria-current") === "page" || el.hasAttribute("data-busy");
        return { el, id: el.dataset.topbarItem!, tier: busyOrCurrent ? Math.max(baseTier, 4) : baseTier, order };
      }),
    );
    for (const candidate of candidates) {
      if (fits()) break;
      candidate.el.setAttribute("data-topbar-overflow", "");
      overflowed.add(candidate.id);
    }
    if (overflowed.size === 0) delete bar.dataset.hasOverflow;
  }

  if (!fits()) bar.dataset.overflows = "";

  // Report overflowed ids in their left-to-right visual order (matching Settings → Top Bar) along with live badge counts.
  const ids: string[] = [];
  const badges: Record<string, number> = {};
  let busy = false;
  for (const el of items) {
    const id = el.dataset.topbarItem!;
    if (!overflowed.has(id)) continue;
    ids.push(id);
    const badgeText = el.querySelector(".downloads-count")?.textContent?.trim();
    if (badgeText) {
      const n = Number.parseInt(badgeText, 10);
      if (Number.isFinite(n) && n > 0) badges[id] = n;
    }
    if (el.hasAttribute("data-busy")) busy = true;
  }
  return { ids, badges, busy };
}

function sameOverflow(a: TopBarOverflow, b: TopBarOverflow) {
  if (a.busy !== b.busy || a.ids.length !== b.ids.length) return false;
  for (let i = 0; i < a.ids.length; i++) if (a.ids[i] !== b.ids[i]) return false;
  const aKeys = Object.keys(a.badges);
  const bKeys = Object.keys(b.badges);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => a.badges[k] === b.badges[k]);
}

/** Keeps `bar` fitted as the window, the interface size, the language or the bar's buttons change. */
export function useTopBarFit(bar: RefObject<HTMLElement | null>, onOverflow?: (overflow: TopBarOverflow) => void) {
  const onOverflowRef = useRef(onOverflow);
  onOverflowRef.current = onOverflow;

  useLayoutEffect(() => {
    const el = bar.current;
    const shell = el?.parentElement;
    if (!el || !shell) return;
    let lastOverflow: TopBarOverflow = { ids: [], badges: {}, busy: false };
    const run = (keep = false) => {
      const next = fit(el, keep);
      if (!sameOverflow(lastOverflow, next)) {
        lastOverflow = next;
        onOverflowRef.current?.(next);
      }
    };
    const refit = () => run(false);
    refit();
    let frame = 0;
    let lastRoom = shell.clientWidth;
    const sized = new ResizeObserver(() => {
      const room = shell.clientWidth;
      if (!room || room === lastRoom) return;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        lastRoom = shell.clientWidth;
        refit();
      });
    });
    sized.observe(shell);
    // Not attributes: fitting sets them, and a download's progress changes them all the time.
    // Ignore mutations inside `.topbar-more` (its own badge dot) so updating overflow badges never loops.
    const changed = new MutationObserver((records) => {
      const relevant = records.some((r) => !(r.target instanceof Node && el.querySelector(":scope > .topbar-more")?.contains(r.target)));
      if (relevant) run(el.hasAttribute("data-pad-look"));
    });
    changed.observe(el, { childList: true, subtree: true, characterData: true });
    let gone = false;
    void document.fonts.ready.then(() => gone || refit());
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      sized.disconnect();
      changed.disconnect();
    };
  }, [bar]);
}
