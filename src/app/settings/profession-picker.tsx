"use client";
/**
 * A head start on "what do you sell?": one list to choose the kind of business from. Choosing writes a first
 * draft into the two text boxes below, which stay ordinary text boxes: the person changes any word there.
 * Folded away, for whoever wants it: ticks for what the draft mentions (the services of that trade and what
 * customers value), so it says what THIS seller does and not what the trade does in general.
 *
 * Choosing another kind of business always writes a new draft into both boxes. Changing the ticks does not
 * overwrite what was typed by hand: a box follows the ticks only while it still holds the text they wrote
 * (or nothing); once edited by hand, a button offers to write it from the ticks again.
 *
 * The kind chosen travels with the form (`profession`), so the next step can start with the kinds of
 * business that seller usually writes to.
 */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { MAX_BENEFITS, MAX_SERVICES, PROFESSIONS, START_BENEFITS, START_SERVICES, offerText, resultText, type Profession } from "@/lib/professions";

// By name, not by id: the form around these fields may carry the same id as one of them.
const field = (name: string) => document.querySelector<HTMLTextAreaElement | HTMLSelectElement>(`textarea[name="${name}"], select[name="${name}"]`);
const write = (name: string, text: string) => {
  const el = field(name);
  if (!el) return;
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

function Ticks({ label, hint, all, chosen, max, onChange }: { label: string; hint: string; all: string[]; chosen: string[]; max: number; onChange: (next: string[]) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-ink">{label}</legend>
      <p className="text-xs text-ink-muted mt-0.5 mb-2">{hint}</p>
      <div className="flex flex-wrap gap-1.5">
        {all.map((item) => {
          const on = chosen.includes(item);
          const full = !on && chosen.length >= max;
          return (
            <button
              key={item}
              type="button"
              className={`chip ${on ? "chip-active" : ""} ${full ? "opacity-50" : ""}`}
              aria-pressed={on}
              disabled={full}
              // Kept in the order of the list, so the sentence reads the same whichever was ticked first.
              onClick={() => onChange(all.filter((x) => (x === item ? !on : chosen.includes(x))))}
            >
              {on && <Icon name="check" className="w-3 h-3" />} {item}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function ProfessionPicker() {
  const [picked, setPicked] = useState<Profession | null>(null);
  const [other, setOther] = useState(false);
  const [services, setServices] = useState<string[]>([]);
  const [benefits, setBenefits] = useState<string[]>([]);
  /** What the ticks last wrote into each box: a box that still holds it (or nothing) follows the ticks. */
  const wrote = useRef({ offer: "", offerResult: "" });
  const [byHand, setByHand] = useState({ offer: false, offerResult: false });

  const follows = (name: "offer" | "offerResult") => {
    const now = field(name)?.value.trim() ?? "";
    return !now || now === wrote.current[name];
  };
  const put = (name: "offer" | "offerResult", text: string, force = false) => {
    if (!force && !follows(name)) {
      setByHand((cur) => ({ ...cur, [name]: true }));
      return;
    }
    write(name, text);
    wrote.current[name] = text;
    setByHand((cur) => ({ ...cur, [name]: false }));
  };

  /**
   * Set when another kind of business was just chosen: that is the person asking for a new draft, so both
   * boxes are rewritten whatever they hold, also words typed by hand. A change of the ticks alone still
   * leaves hand-written text as it is.
   */
  const fresh = useRef(false);

  // The boxes are rewritten whenever the ticks change, and only then: `put` is new on every draw and is not watched.
  useEffect(() => {
    if (picked) put("offer", offerText(picked, services), fresh.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, services]);
  useEffect(() => {
    if (picked) put("offerResult", resultText(benefits), fresh.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, benefits]);
  // After both boxes were written for the new choice.
  useEffect(() => {
    fresh.current = false;
  }, [picked, services, benefits]);

  const pick = (p: Profession | null) => {
    setOther(!p);
    fresh.current = Boolean(p);
    setPicked(p);
    setServices(p ? p.services.slice(0, START_SERVICES) : []);
    setBenefits(p ? p.benefits.slice(0, START_BENEFITS) : []);
    const step = field("firstStep");
    if (step && p) step.value = p.firstStep;
    if (!p) {
      // "Something else": what the ticks wrote is taken out again; their own words stay.
      if (follows("offer")) write("offer", "");
      if (follows("offerResult")) write("offerResult", "");
      wrote.current = { offer: "", offerResult: "" };
      field("offer")?.focus();
    }
  };

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="professionChoice" className="block text-sm font-medium text-ink mb-1.5">
          What kind of business are you?
        </label>
        {/* One list to choose from, not a wall of buttons: the same on a phone and on a desk. */}
        <select
          id="professionChoice"
          className="select"
          value={picked?.key ?? (other ? "other" : "")}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "") return;
            pick(v === "other" ? null : (PROFESSIONS.find((p) => p.key === v) ?? null));
          }}
        >
          <option value="" disabled>
            Choose the closest one
          </option>
          {PROFESSIONS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
          <option value="other">Something else</option>
        </select>
        <p className="text-xs text-ink-muted mt-1.5">{picked ? "A first draft is written below. Change any word. Choosing another kind writes a new draft." : other ? "Describe it in your own words below." : "Choosing one writes a first draft of the two answers below. You can also just type them."}</p>
      </div>

      {picked && (
        <details className="rounded-xl border border-line bg-surface-2/60 px-4 py-3" data-offer-ticks>
          <summary className="disclosure text-sm font-medium">Choose what the draft mentions</summary>
          <div className="space-y-5 mt-3">
            <Ticks label="What do you do?" hint={`Tick what applies, up to ${MAX_SERVICES}.`} all={picked.services} chosen={services} max={MAX_SERVICES} onChange={setServices} />
            <Ticks label="What do your customers value most?" hint={`Up to ${MAX_BENEFITS}.`} all={picked.benefits} chosen={benefits} max={MAX_BENEFITS} onChange={setBenefits} />
            {(byHand.offer || byHand.offerResult) && (
              <p className="text-xs text-ink-muted">
                You changed the text below yourself, so the ticks no longer rewrite it.{" "}
                <button
                  type="button"
                  className="font-semibold text-accent-text underline"
                  onClick={() => {
                    put("offer", offerText(picked, services), true);
                    put("offerResult", resultText(benefits), true);
                  }}
                >
                  Write it from my ticks again
                </button>
              </p>
            )}
          </div>
        </details>
      )}
      <input type="hidden" name="profession" value={picked?.key ?? ""} />
    </div>
  );
}
