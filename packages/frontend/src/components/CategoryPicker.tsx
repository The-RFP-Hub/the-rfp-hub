"use client";

import { DecorativeIcon } from "@/components/IconLabel";
import { UntrustedText } from "@/components/UntrustedText";
import { Field, type FieldChrome } from "@/components/form-fields";
import { type CategoryOption, categoryKey, categoryOptions } from "@/lib/categories";
import { formatCount } from "@/lib/format";
import { loadListings } from "@/lib/open-set";
import { splitList } from "@/lib/opportunity-form";
import { useResource } from "@/lib/resource";
import { useApi } from "@/lib/session";
import { PlusIcon, XMarkIcon } from "@heroicons/react/20/solid";
import { type KeyboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";

type Choice = { kind: "existing"; option: CategoryOption } | { kind: "new"; label: string };

/**
 * Categories are free text, so this suggests instead of restricting: typing narrows the categories
 * listings already carry, and the last choice always creates what was typed. `value` is the form's
 * own comma list.
 */
export function CategoryPicker({
  value,
  onChange,
  onBlur,
  ...chrome
}: FieldChrome & {
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
}) {
  const api = useApi();
  const load = useCallback(() => loadListings(api, "").then(categoryOptions), [api]);
  const { state } = useResource(load);
  const options = state.status === "ready" ? state.data : null;

  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();

  const chosen = splitList(value);
  const chosenKeys = new Set(chosen.map(categoryKey));
  const typed = text.trim();
  const typedKey = categoryKey(typed);
  const matches = (options ?? []).filter(
    (option) =>
      !chosenKeys.has(option.key) &&
      (option.key === typedKey ||
        option.values.some((name) => name.toLowerCase().includes(typed.toLowerCase()))),
  );
  const exact = (options ?? []).find((option) => option.key === typedKey);
  const choices: Choice[] = [
    ...matches
      .sort((a, b) => Number(b.key === typedKey) - Number(a.key === typedKey))
      .map((option) => ({ kind: "existing" as const, option })),
    ...(typedKey && !exact && !chosenKeys.has(typedKey)
      ? [{ kind: "new" as const, label: typed }]
      : []),
  ];
  const expanded = open && choices.length > 0;

  useEffect(() => {
    if (expanded) list.current?.children[active]?.scrollIntoView?.({ block: "nearest" });
  }, [active, expanded]);

  const add = (names: string[]) => {
    const next = [...chosen];
    for (const name of names) {
      const key = categoryKey(name);
      if (!key || next.some((existing) => categoryKey(existing) === key)) continue;
      next.push((options ?? []).find((option) => option.key === key)?.label ?? name);
    }
    onChange(next.join(", "));
    setText("");
    setActive(0);
  };
  const pick = (choice: Choice) => {
    add([choice.kind === "existing" ? choice.option.label : choice.label]);
    setOpen(false);
  };
  const remove = (name: string) => {
    onChange(chosen.filter((item) => item !== name).join(", "));
    input.current?.focus();
  };

  const type = (next: string) => {
    setOpen(true);
    setActive(0);
    // A comma finishes a category, so a pasted list still lands as one entry per name.
    if (!next.includes(",")) return setText(next);
    const parts = next.split(",");
    const rest = parts.pop()?.trimStart() ?? "";
    add(splitList(parts.join(",")));
    setText(rest);
  };

  const key = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) return setOpen(true);
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((active + step + choices.length) % choices.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = choices[active];
      if (expanded && choice) pick(choice);
    } else if (event.key === "Escape") {
      setOpen(false);
    } else if (event.key === "Backspace" && text === "" && chosen.length > 0) {
      onChange(chosen.slice(0, -1).join(", "));
    }
  };

  return (
    <Field {...chrome}>
      {(props) => (
        <div className="category-picker">
          {chosen.length > 0 ? (
            <ul className="category-picker-chosen">
              {chosen.map((name) => (
                <li key={name}>
                  <UntrustedText value={name} />
                  {options && !options.some((option) => option.key === categoryKey(name)) ? (
                    <span className="category-picker-new">new</span>
                  ) : null}
                  <button type="button" aria-label={`Remove ${name}`} onClick={() => remove(name)}>
                    <DecorativeIcon icon={XMarkIcon} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <input
            {...props}
            ref={input}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded ? `${listId}-${active}` : undefined}
            placeholder="Type to find or create…"
            value={text}
            onChange={(event) => type(event.target.value)}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onKeyDown={key}
            onBlur={() => {
              setOpen(false);
              // Text left in the box was meant as a category; dropping it would lose it silently.
              if (typed) add([typed]);
              onBlur?.();
            }}
          />
          <div
            className="category-picker-list"
            id={listId}
            ref={list}
            // biome-ignore lint/a11y/useSemanticElements: a <select> cannot filter or create
            role="listbox"
            aria-label="Categories"
            tabIndex={-1}
            hidden={!expanded}
            // Keeps focus in the input, whose blur would commit the half-typed text.
            onMouseDown={(event) => event.preventDefault()}
          >
            {choices.map((choice, index) => (
              // biome-ignore lint/a11y/useKeyWithClickEvents: the combobox input handles the keys
              <div
                key={choice.kind === "new" ? "new" : choice.option.key}
                id={`${listId}-${index}`}
                // biome-ignore lint/a11y/useSemanticElements: an <option> needs a <select>
                role="option"
                tabIndex={-1}
                aria-selected={index === active}
                className={choice.kind === "new" ? "category-picker-create" : undefined}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(choice)}
              >
                {choice.kind === "new" ? (
                  <>
                    <DecorativeIcon icon={PlusIcon} />
                    <span className="category-menu-name">
                      Create category &ldquo;
                      <UntrustedText value={choice.label} />
                      &rdquo;
                    </span>
                  </>
                ) : (
                  <>
                    <span className="category-menu-name">
                      <UntrustedText value={choice.option.label} />
                    </span>
                    <span className="category-menu-count">{formatCount(choice.option.count)}</span>
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </Field>
  );
}
