import { categoryKey, categoryOptions, inCategories, parseCategories } from "@/lib/categories";
import { CATEGORY_LIST_LIMIT, selectionFromParams } from "@/lib/directory";
import type { OpportunitySummary } from "@/lib/types";
import { describe, expect, it } from "vitest";

const listing = (...categories: string[]) => ({ categories }) as OpportunitySummary;

describe("category options", () => {
  it.each([
    ["DeFi", "Defi"],
    ["Post-Quantum", "post quantum"],
    ["Post-Quantum", "PostQuantum"],
    ["Stablecoin", "Stablecoins"],
  ])("reads %s and %s as one", (a, b) => {
    expect(categoryKey(a)).toBe(categoryKey(b));
  });

  it.each([
    ["Security", "Securities"],
    ["DeFi", "DeFAI"],
    ["Liquid Staking", "Liquid Restaking"],
    ["PQ", "PQC"],
    ["TL", "TLS"],
  ])("keeps %s and %s apart", (a, b) => {
    expect(categoryKey(a)).not.toBe(categoryKey(b));
  });

  it("labels a group with its most used spelling and counts a listing once", () => {
    expect(
      categoryOptions([listing("Wallet"), listing("Wallets"), listing("Wallets", "wallet")]),
    ).toEqual([{ key: "wallet", label: "Wallets", values: ["Wallets", "wallet"], count: 3 }]);
  });

  it("leaves out blanks and values the API would split", () => {
    expect(
      categoryOptions([listing(" ", "Research, Education"), {} as OpportunitySummary]),
    ).toEqual([]);
  });

  it("matches any selected value, ignoring case", () => {
    const items = [listing("PQ"), listing("pqc"), listing("DeFi")];
    expect(inCategories(items, ["pq", "PQC"])).toHaveLength(2);
  });
});

describe("the category list in the address bar", () => {
  it("drops blanks and repeats", () => {
    expect(parseCategories(" PQ, ,pq,PQC")).toEqual(["PQ", "PQC"]);
  });

  it("is cut between values, never inside one", () => {
    const names = Array.from({ length: 100 }, (_, i) => `Category number ${i}`);
    const { category } = selectionFromParams(new URLSearchParams({ category: names.join(",") }));
    expect(category.length).toBeLessThanOrEqual(CATEGORY_LIST_LIMIT);
    expect(names).toContain(category.split(",").at(-1));
  });
});
