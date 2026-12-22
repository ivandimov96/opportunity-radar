"use client";
/**
 * Choosing the kinds of business a seller sells to. One box searches the whole list as you type and takes
 * your own words on Enter; under it every field is one click away and shows how many of its kinds are chosen.
 * What is chosen sits on top as chips. The list is a guide, not a limit: a search passes words to the map,
 * so anything a customer would type works.
 */
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { ALL_BUSINESS_TYPES, ALL_BUSINESS_TYPE_COUNT, filterBusinessTypes } from "@/lib/business-kinds";
import { KIND_MAX_CHARS, MAX_KINDS, tidyKind } from "@/lib/profile-rules";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function KindPicker({ id, values, onChange }: { id: string; values: string[]; onChange: (next: string[]) => void }) {
  const [text, setText] = useState("");
  const chosen = (label: string) => values.some((v) => same(v, label));
  const full = values.length >= MAX_KINDS;
  // The field that opens first: the one the seller already chose from, otherwise the first.
  const [field, setField] = useState(() => ALL_BUSINESS_TYPES.find((f) => f.types.some((t) => values.some((v) => same(v, t))))?.field ?? ALL_BUSINESS_TYPES[0].field);

  const add = (raw: string) => {
    // Only what reads as a kind of business is taken, and only so many of them.
    const v = tidyKind(raw);
    if (v && !full && !chosen(v)) onChange([...values, v]);
    setText("");
  };
  const toggle = (label: string) => (chosen(label) ? onChange(values.filter((v) => !same(v, label))) : add(label.toLowerCase()));

  const q = text.trim();
  const found = useMemo(() => (q.length >= 2 ? filterBusinessTypes(q) : []), [q]);
  const exact = q.length >= 2 && ALL_BUSINESS_TYPES.some((f) => f.types.some((t) => same(t, q)));
  const own = q.length >= 2 && !exact && !chosen(q) && Boolean(tidyKind(q));
  const shown = ALL_BUSINESS_TYPES.find((f) => f.field === field) ?? ALL_BUSINESS_TYPES[0];
  const countIn = (types: string[]) => types.filter(chosen).length;

  const Chip = ({ label }: { label: string }) => {
    const on = chosen(label);
    return (
      <button type="button" className={`chip ${on ? "chip-active" : ""}`} aria-pressed={on} disabled={!on && full} onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(label)}>
        <Icon name={on ? "check" : "plus"} className="w-3.5 h-3.5" /> {label}
      </button>
    );
  };

  return (
    <div>
      {/* What is chosen, always in view. */}
      <div className="rounded-xl border border-line bg-surface-2/60 px-3.5 py-3">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-ink-muted">
            {values.length ? `${values.length} chosen` : "Nothing chosen yet"}
            <span className="font-normal text-ink-faint"> · up to {MAX_KINDS}</span>
          </span>
          {values.length > 1 && (
            <button type="button" className="text-xs text-ink-muted hover:text-ink underline underline-offset-2" onClick={() => onChange([])}>
              Clear all
            </button>
          )}
        </div>
        {values.length > 0 ? (
          <ul className="flex flex-wrap gap-1.5 mt-2" aria-label="Chosen kinds of business">
            {values.map((v) => (
              <li key={v} className="inline-flex items-center gap-1 rounded-full bg-accent-soft text-accent-text text-sm font-medium pl-3 pr-1 h-8">
                {v}
                <button type="button" className="w-6 h-6 rounded-full grid place-items-center hover:bg-black/10" onClick={() => onChange(values.filter((x) => x !== v))} aria-label={`Remove ${v}`}>
                  <Icon name="x" className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-ink-muted mt-1.5">Search below, or open a field and tick the kinds of business you sell to.</p>
        )}
      </div>

      {/* One box: it searches the whole list, and takes your own words on Enter. */}
      <div className="relative mt-3">
        <Icon name="search" className="w-4 h-4 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={id}
          className="input pl-9"
          value={text}
          placeholder={`Search ${ALL_BUSINESS_TYPE_COUNT} kinds of business, or type your own`}
          autoComplete="off"
          maxLength={KIND_MAX_CHARS}
          disabled={full}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds what is typed; it must not save the whole page.
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Escape") setText("");
          }}
        />
      </div>
      {full && <p className="text-xs text-ink-muted mt-1.5">{MAX_KINDS} is the most the searches can work through. Remove one to add another.</p>}

      {q.length >= 2 ? (
        // Searching: every match, under the field it belongs to.
        <div className="mt-3 space-y-3" aria-live="polite">
          {own && (
            <button type="button" className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => add(q)} disabled={full}>
              <Icon name="plus" className="w-3.5 h-3.5" /> Add “{q}” in your own words
            </button>
          )}
          {found.map((f) => (
            <div key={f.field}>
              <div className="text-xs font-semibold text-ink-muted mb-1.5">{f.field}</div>
              <div className="flex flex-wrap gap-1.5">
                {f.types.slice(0, 24).map((t) => (
                  <Chip key={t} label={t} />
                ))}
              </div>
            </div>
          ))}
          {!found.length && !own && <p className="text-sm text-ink-muted">Nothing in the list matches. Press Enter to add it in your own words.</p>}
        </div>
      ) : (
        // Browsing: every field in view with what is chosen in it, and the kinds of the open one under them.
        <div className="mt-3">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Fields">
            {ALL_BUSINESS_TYPES.map((f) => {
              const on = f.field === shown.field;
              const n = countIn(f.types);
              return (
                <button key={f.field} type="button" role="tab" aria-selected={on} onClick={() => setField(f.field)} className={`inline-flex items-center gap-1.5 px-2.5 h-8 rounded-[var(--radius-sm)] text-xs font-semibold border ${on ? "bg-surface-3 text-ink border-line" : "text-ink-muted border-transparent hover:text-ink hover:bg-surface-2"}`}>
                  {f.field}
                  {n > 0 && <span className="rounded-full bg-accent-soft text-accent-text text-[0.7rem] font-semibold px-1.5 leading-5">{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-3" role="tabpanel" aria-label={shown.field}>
            {shown.types.map((t) => (
              <Chip key={t} label={t} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
