"use client";

import { TOPIC_SHORTCUTS } from "@/lib/directory";

export function TopicPills({ query, onPick }: { query: string; onPick: (q: string) => void }) {
  const current = query.trim().toLowerCase();
  return (
    <fieldset className="type-pills">
      <legend className="visually-hidden">Topic</legend>
      {TOPIC_SHORTCUTS.map((topic) => {
        const active = current === topic.q;
        return (
          <button
            key={topic.label}
            type="button"
            aria-pressed={active}
            onClick={() => onPick(active ? "" : topic.q)}
          >
            {topic.label}
          </button>
        );
      })}
    </fieldset>
  );
}
