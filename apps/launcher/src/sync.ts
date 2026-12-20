/**
 * Library sync with a signed-in account (plan: "Library and sync"). The
 * library lives on the device; these pure steps fold the account's copy in
 * and pick out what still has to be saved to it. Installs are kept apart and
 * never touched here.
 */
import type { Entry, ReleaseFormat, Verdict } from "@quiverlauncher/api";
import { forPlatforms, type Platform } from "./platforms";
import type { CustomApp, LibraryItem } from "./store";

/** An app in the account's library (library.list on the site). */
export type ServerItem = {
  /** The catalog entry's id, or "github:owner/repo" for a custom app. */
  key: string;
  entryId?: string;
  slug?: string;
  custom?: CustomApp;
  name?: string;
  artUrl?: string;
  tags?: string[];
  consoles?: string[];
  removed: boolean;
  updatedAt: number;
};
/**
 * A change for library.save. An add fills only fields the account left
 * empty; an edit sets the fields it names, and null clears one.
 */
export type Change = {
  key: string;
  add?: true;
  /** What an add stands for: a catalog entry or a custom app. */
  entryId?: string;
  custom?: CustomApp;
  name?: string | null;
  artUrl?: string | null;
  tags?: string[] | null;
  consoles?: string[] | null;
  removed?: true;
};

/**
 * Signing in: the guest library's apps join the account. Apps another
 * account left here (its installed apps stay after signing out) go with it.
 * Apps on this computer only (local apps) stay out of every account.
 */
export function joinAccount(local: LibraryItem[], account: string): LibraryItem[] {
  return local.flatMap((item) => {
    if (item.local) return [item];
    if (item.account) return item.account === account ? [item] : [];
    return [{ ...item, account, pending: { added: true } }];
  });
}

/** The account's values win, except fields changed here and not saved yet. */
export function applyServer(local: LibraryItem[], server: ServerItem[], account: string): LibraryItem[] {
  const items = new Map(local.map((i) => [i.id, i]));
  for (const s of server) {
    const mine = items.get(s.key);
    const pending = mine?.pending ?? {};
    if (s.removed) {
      // Removed elsewhere: it leaves the library here; an install stays.
      if (mine && !pending.added && !mine.removed) items.delete(mine.id);
      continue;
    }
    if (mine?.removed) continue;
    const overrides = { ...mine?.overrides };
    if (!pending.added) {
      if (!pending.name) overrides.name = s.name;
      if (!pending.cover) overrides.cover = s.artUrl;
      if (!pending.tags) overrides.tags = s.tags;
      if (!pending.consoles) overrides.consoles = s.consoles;
    }
    items.set(s.key, {
      addedAt: s.updatedAt,
      ...mine,
      id: s.key,
      slug: s.slug ?? mine?.slug ?? "",
      ...(s.custom ? { custom: s.custom } : {}),
      account,
      overrides,
    });
  }
  return [...items.values()];
}

/** The part of the Convex client that follows a query. */
export type QueryWatcher<Q> = {
  watchQuery(query: Q, args: Record<string, unknown>): { onUpdate(callback: () => void): () => void; localQueryResult(): unknown };
};

/**
 * Follows the account's library for applyServer: all of it once, then only
 * what changed since the newest item had (library.changes), so an edit, or
 * Convex re-running the query when the sign-in refreshes, no longer re-reads
 * every app on the site. A site without changes sends the whole library each
 * time (library.list). Each call hands on the whole library as far as it is
 * known, so a call React folds into the next one loses nothing. Returns the
 * stop.
 */
export function followLibrary<Q>(client: QueryWatcher<Q>, fns: { changes: Q; list: Q }, onItems: (items: ServerItem[]) => void): () => void {
  let since = 0;
  let whole = false;
  const known = new Map<string, ServerItem>();
  let stop = () => {};
  const follow = () => {
    stop();
    const watch = whole ? client.watchQuery(fns.list, {}) : client.watchQuery(fns.changes, { since });
    const read = () => {
      let items: ServerItem[] | undefined;
      try {
        items = watch.localQueryResult() as ServerItem[] | undefined;
      } catch (e) {
        // A site without changes: the whole library, as before. Any other failure waits for the next result.
        if (!whole && /Could not find (public )?function/.test(String(e))) {
          whole = true;
          follow();
        }
        return;
      }
      if (!items) return;
      if (whole) return onItems(items);
      for (const item of items) if (item.updatedAt >= (known.get(item.key)?.updatedAt ?? 0)) known.set(item.key, item);
      onItems([...known.values()]);
      const newest = items.reduce((n, i) => Math.max(n, i.updatedAt), since);
      if (newest > since) {
        since = newest;
        follow();
      }
    };
    stop = watch.onUpdate(read);
    read();
  };
  follow();
  return () => stop();
}

/**
 * Whether the account can store an app from this host. It knows github.com and
 * gitlab.com; a self-hosted GitHub or GitLab, and every other host, stays on
 * this computer until the account stores a host with an app.
 */
export const syncableCustom = (custom: Pick<CustomApp, "provider" | "host">) =>
  (custom.provider === "github" || custom.provider === "gitlab") && !custom.host;

/** What still has to reach the account. */
export function changesFrom(local: LibraryItem[], account: string): Change[] {
  return local
    .filter((i) => i.pending && i.account === account && !i.local && (!i.custom || syncableCustom(i.custom)))
    .map(({ id, pending = {}, overrides = {}, removed, custom }): Change => {
      if (removed) return { key: id, removed: true };
      const added = custom ? { add: true as const, custom } : { add: true as const, entryId: id };
      const change: Change = { key: id, ...(pending.added ? added : {}) };
      const fields = [["name", "name"], ["cover", "artUrl"], ["tags", "tags"], ["consoles", "consoles"]] as const;
      for (const [mine, theirs] of fields) {
        const value = overrides[mine];
        // An add sends what's set; an edit sends what changed, null to clear.
        if (pending.added ? value !== undefined : pending[mine]) Object.assign(change, { [theirs]: value ?? null });
      }
      return change;
    });
}

/**
 * The player's name, cover and pictures for an app. A signed-in app's name and
 * cover are saved to the account when they change; its pictures stay on this
 * device, so changing only those leaves nothing to save.
 */
export function customized(item: LibraryItem, { name, cover, pictures }: Pick<NonNullable<LibraryItem["overrides"]>, "name" | "cover" | "pictures">): LibraryItem {
  const was = item.overrides ?? {};
  const changed = { ...(name !== was.name ? { name: true } : {}), ...(cover !== was.cover ? { cover: true } : {}) };
  const pending = item.account && Object.keys(changed).length ? { ...item.pending, ...changed } : item.pending;
  return { ...item, overrides: { ...was, name, cover, pictures }, pending };
}

/**
 * After saving `sent` to the account: an app whose change is still the one
 * sent has nothing left to save, and a removal that reached its account
 * leaves. One changed again meanwhile is saved again; one only replaced (new
 * pictures, the account's copy folded in) is not.
 */
export function afterSaving(local: LibraryItem[], sent: Change[], account: string): LibraryItem[] {
  const was = new Map(sent.map((c) => [c.key, JSON.stringify(c)]));
  const done = new Set(changesFrom(local, account).filter((c) => was.get(c.key) === JSON.stringify(c)).map((c) => c.key));
  return local.flatMap((i) => (!done.has(i.id) ? [i] : i.removed ? [] : [{ ...i, pending: undefined }]));
}

/**
 * A playlist in the library (a collection, on the site). It shows the apps
 * picked for it by hand, and the apps that match every filter it sets: any of
 * its tags (the player's or the catalog's), consoles (or a maker's, as
 * "maker:Nintendo"), platforms and project types, its AI use, installed or not, who manages it, and words
 * in the app's name or its games' (Zelda). Without filters it's just the picked apps. A followed playlist mirrors one someone
 * shared, and its apps come from the site.
 */
export type Collection = {
  /** Made here, kept once it syncs. */
  key: string;
  name: string;
  tags: string[];
  consoles: string[];
  installed?: "yes" | "no";
  projectTypes?: string[];
  ai?: "no-generated" | "no-ai";
  /** Who looks after its apps: Quiver, or the player (added from this computer). Each computer answers this for its own apps. */
  managed?: "quiver" | "manual";
  /** Words the app's name or one of its games' has, all of them, like "zelda". Kept on this device; the site doesn't store it yet. */
  search?: string;
  /** Platforms the app has a release for, any of them. */
  platforms?: Platform[];
  /** Player-report verdicts, any of them. Kept on this device like `search` and `icon`. */
  verdicts?: Verdict[];
  /** Downloadable release asset formats, any of them. Kept on this device like `search` and `icon`. */
  formats?: ReleaseFormat[];
  /** The app whose icon shows on the playlist's tab, by library key; else its first app's. Kept on this device like `search`. */
  icon?: string;
  /** Apps picked by hand, by library key. */
  apps?: string[];
  /** The shared playlist this one follows, by its slug. */
  follows?: string;
  /** Shared (the site says so; set here as soon as it's shared). */
  shared?: { slug: string };
  order: number;
  removed?: boolean;
  /** Changed here and not yet saved to the account. */
  pending?: boolean;
  /** The account this collection last synced with. */
  account?: string;
};
/** A key for a collection made here. */
export const newKey = () => `c_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
/** A collection in the account (libraryCollections.list on the site). */
export type ServerCollection = Omit<Collection, "pending" | "account"> & { removed: boolean; updatedAt: number };

/** Signing in brings this device's collections along; the account's win unless changed here. */
export function applyServerCollections(local: Collection[], server: ServerCollection[], account: string): Collection[] {
  const mine = new Map(
    local.flatMap((c) => (!c.account ? [{ ...c, account, pending: true }] : c.account === account ? [c] : [])).map((c) => [c.key, c]),
  );
  for (const { updatedAt: _, ...s } of server) {
    const here = mine.get(s.key);
    if (here?.pending) continue;
    if (s.removed) {
      mine.delete(s.key);
      continue;
    }
    // Apps on this computer only never reach the account: they stay on the playlist here.
    const local = (here?.apps ?? []).filter((id) => id.startsWith("local:"));
    // Nor do its words, icon, verdicts, and formats (kept locally on this device).
    const kept = {
      ...(here?.search ? { search: here.search } : {}),
      ...(here?.icon ? { icon: here.icon } : {}),
      ...(here?.verdicts?.length ? { verdicts: here.verdicts } : {}),
      ...(here?.formats?.length ? { formats: here.formats } : {}),
    };
    mine.set(s.key, { ...s, ...(local.length ? { apps: [...(s.apps ?? []), ...local] } : {}), ...kept, removed: undefined, account });
  }
  return [...mine.values()];
}

type Filters = Pick<Collection, "tags" | "consoles" | "installed" | "projectTypes" | "ai" | "managed" | "search" | "platforms" | "verdicts" | "formats">;
/** What a playlist or the library filters ask of an app. */
export type AppFacts = {
  id?: string;
  tags: string[];
  consoles: string[];
  installed: boolean;
  /** The player looks after it here: added from this computer, or linked to a catalog app and still played from its own files. */
  manual?: boolean;
  projectType?: string;
  aiLevel?: string;
  /** The platforms it has releases for (its entry's supportedOS). */
  platforms?: Entry["supportedOS"];
  /** Majority 4-tier player-report verdict for catalog apps. */
  verdict?: Verdict;
  /** Downloadable release asset formats for catalog apps (its entry's releaseFormats). */
  releaseFormats?: ReleaseFormat[];
  /** The app's name and its games'. */
  names?: string[];
};

const wordsOf = (search?: string) => (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** Whether any filter is set; without one, a playlist is only its picked apps. */
export const hasFilters = (c: Filters) =>
  Boolean(c.tags.length || c.consoles.length || c.installed || c.projectTypes?.length || c.ai || c.managed || c.platforms?.length || c.verdicts?.length || c.formats?.length || wordsOf(c.search).length);

/**
 * Whether an app matches every filter that's set. `makers` gives each console's
 * maker, for "maker:Nintendo". AI use as the site filters it: "no-generated"
 * hides mostly AI-made apps, "no-ai" any AI use. Platforms as the library
 * goes by them (forPlatforms): one whose platforms aren't known matches.
 */
export function matches(c: Filters, app: AppFacts, makers: Record<string, string> = {}) {
  const tags = new Set(app.tags.map((t) => t.toLowerCase()));
  const names = (app.names ?? []).join(" ").toLowerCase();
  const consoleOk = (want: string) => (want.startsWith("maker:") ? app.consoles.some((id) => makers[id] === want.slice(6)) : app.consoles.includes(want));
  return (
    (!c.tags.length || c.tags.some((t) => tags.has(t.toLowerCase()))) &&
    (!c.consoles.length || c.consoles.some(consoleOk)) &&
    (!c.installed || (c.installed === "yes") === app.installed) &&
    (!c.managed || (c.managed === "manual") === Boolean(app.manual)) &&
    (!c.projectTypes?.length || c.projectTypes.includes(app.projectType ?? "")) &&
    (!c.ai || (c.ai === "no-ai" ? !app.aiLevel || app.aiLevel === "none" : app.aiLevel !== "generated")) &&
    (!c.platforms?.length || forPlatforms({ supportedOS: app.platforms ?? [] }, c.platforms)) &&
    (!c.verdicts?.length || (app.verdict !== undefined && c.verdicts.includes(app.verdict))) &&
    (!c.formats?.length || Boolean(app.releaseFormats?.some((f) => c.formats!.includes(f)))) &&
    wordsOf(c.search).every((w) => names.includes(w))
  );
}

/** Whether an app is on a playlist: picked for it, or matching its filters. */
export function inCollection(c: Filters & Pick<Collection, "apps">, app: AppFacts, makers: Record<string, string> = {}) {
  return Boolean(app.id && c.apps?.includes(app.id)) || (hasFilters(c) && matches(c, app, makers));
}

/**
 * `keys` (the player's playlists) with `key` moved to just before `before`, or to the end when that's undefined: what a
 * drop or a Move up or down asks for.
 */
export function movedKey(keys: string[], key: string, before?: string): string[] {
  const rest = keys.filter((k) => k !== key);
  const at = before === undefined ? rest.length : rest.indexOf(before);
  return at < 0 ? keys : [...rest.slice(0, at), key, ...rest.slice(at)];
}

/**
 * The collections numbered in the order of `keys` (the playlists as the library shows them, 0 first). Only the ones
 * whose place changed are new objects marked to save, so the account gets them in one save.
 */
export function reordered(collections: Collection[], keys: string[], account?: string): Collection[] {
  const at = new Map(keys.map((k, i) => [k, i]));
  return collections.map((c) => {
    const order = at.get(c.key);
    if (order === undefined || c.removed || c.order === order) return c;
    const synced = c.account ?? account;
    return { ...c, order, account: synced, pending: synced ? true : undefined };
  });
}

/**
 * The playlists once an app leaves the library: it comes off each one it was picked for, and isn't the icon of any. Only the playlists changed are new objects, to save to `account` when there is one.
 */
export function withoutApp(collections: Collection[], id: string, account?: string): Collection[] {
  return collections.map((c) => {
    if (c.removed || c.follows || !(c.apps?.includes(id) || c.icon === id)) return c;
    const { icon, ...rest } = c;
    const synced = c.account ?? account;
    return { ...rest, ...(icon && icon !== id ? { icon } : {}), apps: c.apps?.filter((a) => a !== id), account: synced, pending: synced ? true : undefined };
  });
}
