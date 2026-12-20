import { describe, expect, test } from "vitest";
import { sortFoldCandidates } from "./top-bar-fit";

describe("sortFoldCandidates", () => {
  test("folds utility actions right-to-left before account, inactive pages, and active/busy pages", () => {
    const items = [
      { id: "grid", tier: 1, order: 0 },
      { id: "tv", tier: 1, order: 1 },
      { id: "account", tier: 2, order: 2 },
      { id: "theme", tier: 1, order: 3 },
      { id: "sound", tier: 1, order: 4 },
      { id: "downloads", tier: 4, order: 5 },
      { id: "community", tier: 3, order: 6 },
    ];
    expect(sortFoldCandidates(items).map((i) => i.id)).toEqual([
      "sound",
      "theme",
      "tv",
      "grid",
      "account",
      "community",
      "downloads",
    ]);
  });

  test("does not mutate the input array", () => {
    const items = [
      { id: "a", tier: 2, order: 0 },
      { id: "b", tier: 1, order: 1 },
    ];
    sortFoldCandidates(items);
    expect(items.map((i) => i.id)).toEqual(["a", "b"]);
  });
});
