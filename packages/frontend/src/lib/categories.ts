/**
 * `categories[]` is free text in the Standard, so the filter's options are read out of the listings
 * themselves: a category exists here as soon as one listing carries it.
 *
 * Spellings that differ only by case, spaces, hyphens or a plain plural "s" are offered as one
 * option. Nothing fuzzier is safe: "DeFi" and "DeFAI", or "Liquid Staking" and "Liquid Restaking",
 * are one or two letters apart and mean different things.
 */
import type { OpportunitySummary } from "./types";

export interface CategoryOption {
  key: string;
  /** The spelling most listings use. */
  label: string;
  /** Every spelling, because the API compares whole values and only ignores case. */
  values: string[];
  count: number;
}

export function categoryKey(value: string): string {
  const compact = value
    .trim()
    .toLowerCase()
    .replace(/[\s_\p{Pd}]+/gu, "");
  return /^.{3,}[^s]s$/u.test(compact) ? compact.slice(0, -1) : compact;
}

/** The comma list held by the address bar and sent to the API, as separate values. */
export function parseCategories(value: string): string[] {
  const seen = new Map<string, string>();
  for (const part of value.split(",")) {
    const text = part.trim();
    if (text && !seen.has(text.toLowerCase())) seen.set(text.toLowerCase(), text);
  }
  return [...seen.values()];
}

/** Most used first. A value holding a comma is left out: the API would read it as two. */
export function categoryOptions(items: readonly OpportunitySummary[]): CategoryOption[] {
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>();
  for (const item of items) {
    const counted = new Set<string>();
    for (const raw of item.categories ?? []) {
      const value = raw.trim();
      const key = categoryKey(value);
      if (!key || value.includes(",")) continue;
      const group = groups.get(key) ?? { count: 0, spellings: new Map<string, number>() };
      group.spellings.set(value, (group.spellings.get(value) ?? 0) + 1);
      if (!counted.has(key)) group.count += 1;
      counted.add(key);
      groups.set(key, group);
    }
  }
  return [...groups]
    .map(([key, { count, spellings }]) => {
      const ranked = [...spellings]
        .sort(([a, an], [b, bn]) => bn - an || a.localeCompare(b))
        .map(([value]) => value);
      return { key, label: ranked[0] ?? key, values: parseCategories(ranked.join(",")), count };
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The options plus any selected category no listing carries, so every selection can be undone. */
export function withSelected(
  options: readonly CategoryOption[],
  selected: readonly string[],
): CategoryOption[] {
  const known = new Set(options.map((option) => option.key));
  const missing = new Map<string, CategoryOption>();
  for (const value of selected) {
    const key = categoryKey(value);
    if (known.has(key)) continue;
    const option = missing.get(key);
    if (option) option.values.push(value);
    else missing.set(key, { key, label: value, values: [value], count: 0 });
  }
  return [...missing.values(), ...options];
}

export function isSelected(option: CategoryOption, selected: readonly string[]): boolean {
  return selected.some((value) => categoryKey(value) === option.key);
}

export function toggleCategory(option: CategoryOption, selected: readonly string[]): string[] {
  return isSelected(option, selected)
    ? selected.filter((value) => categoryKey(value) !== option.key)
    : [...selected, ...option.values];
}

export function selectedLabels(
  options: readonly CategoryOption[],
  selected: readonly string[],
): string[] {
  return withSelected(options, selected)
    .filter((option) => isSelected(option, selected))
    .map((option) => option.label);
}

/** The API's own rule: any one of the values, ignoring case. */
export function inCategories(
  items: readonly OpportunitySummary[],
  selected: readonly string[],
): readonly OpportunitySummary[] {
  if (selected.length === 0) return items;
  const wanted = new Set(selected.map((value) => value.toLowerCase()));
  return items.filter((item) =>
    item.categories?.some((value) => wanted.has(value.trim().toLowerCase())),
  );
}
