"use client";

import { DecorativeIcon } from "@/components/IconLabel";
import { UntrustedText } from "@/components/UntrustedText";
import {
  type CategoryOption,
  isSelected,
  selectedLabels,
  toggleCategory,
  withSelected,
} from "@/lib/categories";
import { formatCount } from "@/lib/format";
import { ChevronDownIcon, TagIcon } from "@heroicons/react/20/solid";
import { useEffect, useId, useRef, useState } from "react";

/**
 * The category filter: a button that discloses a checklist. Several categories can be on at once,
 * and a listing matches when it carries any of them.
 */
export function CategoryMenu({
  options,
  failed = false,
  selected,
  showCounts = true,
  onChange,
}: {
  /** `null` while the listings are loading. */
  options: readonly CategoryOption[] | null;
  failed?: boolean;
  selected: readonly string[];
  showCounts?: boolean;
  onChange: (selected: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const closeFromOutside = (event: Event) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("focusin", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("focusin", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [open]);

  const all = withSelected(options ?? [], selected);
  const needle = find.trim().toLowerCase();
  const shown = needle
    ? all.filter((option) => option.values.some((value) => value.toLowerCase().includes(needle)))
    : all;
  const labels = selectedLabels(options ?? [], selected);

  return (
    <div className={`category-menu${labels.length > 0 ? " is-active" : ""}`} ref={root}>
      <button
        ref={toggle}
        type="button"
        className="category-menu-toggle"
        aria-expanded={open}
        aria-controls={`${id}-panel`}
        onClick={() => {
          setFind("");
          setOpen(!open);
        }}
      >
        <DecorativeIcon icon={TagIcon} />
        <span className="category-menu-label">
          {labels.length === 1 ? (
            <>
              <span className="visually-hidden">Category: </span>
              <UntrustedText value={labels[0] ?? ""} />
            </>
          ) : labels.length > 1 ? (
            `${labels.length} categories`
          ) : (
            "Category"
          )}
        </span>
        <DecorativeIcon icon={ChevronDownIcon} className="category-menu-caret" />
      </button>

      {/*
       * Focusable so that pressing the mouse on an option's text keeps focus in here. Otherwise the
       * browser gives it to the page's focusable <main>, and the menu closes as if left.
       */}
      <div className="category-menu-panel" id={`${id}-panel`} tabIndex={-1} hidden={!open}>
        <input
          type="search"
          aria-label="Find a category"
          placeholder="Find a category…"
          value={find}
          onChange={(event) => setFind(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
        />
        <fieldset className="category-menu-options">
          <legend className="visually-hidden">Categories</legend>
          {shown.map((option) => (
            <label key={option.key}>
              <input
                type="checkbox"
                checked={isSelected(option, selected)}
                onChange={() => onChange(toggleCategory(option, selected))}
              />
              <span className="category-menu-name">
                <UntrustedText value={option.label} />
              </span>
              {showCounts && options ? (
                <span className="category-menu-count">{formatCount(option.count)}</span>
              ) : null}
            </label>
          ))}
        </fieldset>
        {failed ? (
          <p className="category-menu-note">We couldn&rsquo;t load the categories.</p>
        ) : options === null ? (
          <p className="category-menu-note">Loading categories…</p>
        ) : shown.length === 0 ? (
          <p className="category-menu-note">No category matches.</p>
        ) : null}
        {labels.length > 0 ? (
          <button type="button" className="category-menu-clear" onClick={() => onChange([])}>
            Clear categories
          </button>
        ) : null}
      </div>
    </div>
  );
}
