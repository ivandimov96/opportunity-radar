"use client";
/**
 * "What makes a business worth writing to?": tick ready-made signs, or add your own in a few words.
 * The research checks every website for what is ticked. Nothing has to be ticked.
 */
import { useState } from "react";
import { Icon } from "@/components/icons";
import { MAX_SIGNS, SIGN_MAX_CHARS, joinSigns, parseSigns, sameSign } from "@/lib/fit-signs";

export function FitSignsPicker({ initial, suggestions }: { initial: string; suggestions: string[] }) {
  const [signs, setSigns] = useState<string[]>(() => parseSigns(initial));
  const [text, setText] = useState("");
  const has = (s: string) => signs.some((x) => sameSign(x, s));
  const full = signs.length >= MAX_SIGNS;
  const toggle = (s: string) => setSigns((cur) => (cur.some((x) => sameSign(x, s)) ? cur.filter((x) => !sameSign(x, s)) : cur.length >= MAX_SIGNS ? cur : [...cur, s]));
  const add = () => {
    const [s] = parseSigns(text);
    if (s && !has(s) && !full) setSigns((cur) => [...cur, s]);
    setText("");
  };
  // What the seller wrote themselves: everything chosen that is not one of the ready-made lines.
  const own = signs.filter((s) => !suggestions.some((x) => sameSign(x, s)));

  return (
    <div id="fitSignsPicker">
      <input type="hidden" name="fitSigns" value={joinSigns(signs)} />
      <ul className="space-y-1.5" aria-label="Signs to look for">
        {[...suggestions, ...own].map((s) => {
          const on = has(s);
          return (
            <li key={s}>
              <button type="button" role="checkbox" aria-checked={on} disabled={!on && full} onClick={() => toggle(s)} className={`w-full flex items-center gap-3 text-left rounded-[var(--radius-sm)] border px-3.5 py-2.5 text-sm ${on ? "border-accent bg-accent-soft/50 text-ink font-medium" : "border-line text-ink hover:bg-surface-2"}`}>
                <span className={`w-5 h-5 rounded-md border grid place-items-center shrink-0 ${on ? "bg-[var(--accent)] border-transparent text-white" : "border-line bg-surface"}`} aria-hidden="true">
                  {on && <Icon name="check" className="w-3.5 h-3.5" />}
                </span>
                {s}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2 mt-3">
        <input
          id="fitSignOwn"
          className="input"
          value={text}
          maxLength={SIGN_MAX_CHARS}
          disabled={full}
          placeholder="Something else? For example: they sell to restaurants"
          aria-label="Add a sign of your own"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter adds the line; it must not send the whole page.
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />
        <button type="button" className="btn" onClick={add} disabled={full || !text.trim()}>
          Add
        </button>
      </div>
      <p className="text-xs text-ink-muted mt-2">{signs.length ? `${signs.length} ticked.` : "Nothing ticked: every business of the kinds you chose is looked at the same way."} You can change this any time in Settings.</p>
    </div>
  );
}
