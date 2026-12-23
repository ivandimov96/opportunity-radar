"use client";
/**
 * Starting a search: a filter panel. Every setting the search engine takes (src/lib/search-input.ts) is here,
 * in named groups that open and close; a closed group shows its current value. The panel on the right
 * repeats the whole search and holds the button. Nothing is described unless it has to be.
 *
 * Research is never chosen for the person: a search only lists unless they switch research on.
 * Server-validated: on an error the page comes back with what was entered, the group opened and the message
 * under its field. Location data is bundled; the only network calls are to this app's own /api/regions and
 * /api/places.
 */
import { useActionState, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createSearch, type CreateSearchState } from "@/app/actions";
import { Callout, Icon } from "@/components/ui";
import { ALL_BUSINESS_TYPE_COUNT, BUSINESS_KIND_GROUPS, filterBusinessTypes, type BusinessKind } from "@/lib/business-kinds";
import { distanceChoices, distanceText, nearestChoiceKm } from "@/lib/distance";
import type { RawSearchValues } from "@/lib/search-input";
import { CitySelect, type Suggestion } from "./city-select";

/** A search that was run before: what was looked for and where. */
export interface PastSearch {
  id: string;
  what: string;
  country: string;
  city: string | null;
  at: string;
  /** Businesses it added; null while it has not finished. */
  created: number | null;
}
/** A ready-made type of business with its sub-categories. */
export interface Preset {
  key: string;
  label: string;
  segments: { key: string; label: string }[];
}
interface Named {
  code: string;
  name: string;
}
type IconName = React.ComponentProps<typeof Icon>["name"];

const REGION_WORD: Record<string, string> = { US: "State", GB: "Nation", CA: "Province", AU: "State", DE: "State", IE: "County" };
const daysAgo = (iso: string) => {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
};
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function FindBox(props: { kinds: string[]; presets: Preset[]; defaults: RawSearchValues; home: Suggestion | null; countries: Named[]; initialRegions: Named[]; allowedCountries: string[]; past: PastSearch[]; /** The numbers of businesses one search may list. */ sizes: number[]; /** Website reading is set up, so research can run. */ canResearch: boolean; offers: { id: string; name: string }[]; /** Why no search can run here, when none can. */ problem: string | null }) {
  const [state, action, pending] = useActionState<CreateSearchState, FormData>(createSearch, null);
  // The fields start again from what was sent whenever the server answers.
  return <Fields key={state ? JSON.stringify(state.values) : "start"} {...props} state={state} action={action} pending={pending} />;
}

/** One group of the panel: a header that says what is set, and its rows when open. */
function Group({ icon, title, value, open, onToggle, bad, children }: { icon: IconName; title: string; value: string; open: boolean; onToggle: () => void; bad?: boolean; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full flex items-center gap-3 px-5 h-14 text-left hover:bg-surface-2">
        <Icon name={icon} className="w-4 h-4 text-ink-muted shrink-0" />
        <span className="text-sm font-semibold w-32 shrink-0">{title}</span>
        <span className={`text-sm min-w-0 flex-1 truncate ${bad ? "text-bad" : "text-ink-muted"}`}>{value}</span>
        <Icon name="chevronRight" className={`w-4 h-4 text-ink-faint shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {/* Closed, the rows stay in the form (their values are sent) and out of view. */}
      <div hidden={!open} className="px-5 pb-6 pt-3 space-y-4">
        {children}
      </div>
    </section>
  );
}

/** One setting: its name on the left, its control on the right. */
function Row({ label, htmlFor, error, children }: { label: string; htmlFor?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-start">
      <label htmlFor={htmlFor} className="text-sm text-ink-muted sm:pt-2">
        {label}
      </label>
      <div className="min-w-0">
        {children}
        {error && (
          <p className="text-xs text-bad mt-1" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** One choice out of a few: equal parts of one control, the same width in every row. */
function Seg<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid w-full sm:w-[26rem] max-w-full rounded-[var(--radius-sm)] border border-line-strong bg-surface p-0.5 gap-0.5 ${disabled ? "opacity-50" : ""}`} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = o.v === value;
        return (
          <button key={String(o.v)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.v)} className={`h-8 px-2 rounded-[calc(var(--radius-sm)-2px)] text-sm tabular-nums truncate ${on ? "bg-accent-soft text-accent-text font-semibold" : "text-ink-muted hover:bg-surface-2 hover:text-ink"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** A number set by typing or by the two buttons, in the same frame as the other controls; empty means any. */
function Stepper({ id, label, value, onChange, step = 5, max = 100000, unit }: { id: string; label: string; value: number; onChange: (n: number) => void; step?: number; max?: number; unit: string }) {
  const set = (n: number) => onChange(Math.max(0, Math.min(max, Math.floor(n) || 0)));
  const side = "h-8 rounded-[calc(var(--radius-sm)-2px)] grid place-items-center text-ink-muted hover:bg-surface-2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="grid w-full sm:w-[26rem] max-w-full grid-cols-[2.5rem_minmax(0,1fr)_2.5rem] items-center rounded-[var(--radius-sm)] border border-line-strong bg-surface p-0.5 gap-0.5 focus-within:border-accent">
      <button type="button" className={side} onClick={() => set(value - step)} disabled={value <= 0} aria-label={`Fewer ${unit}`}>
        <Icon name="minus" className="w-4 h-4" />
      </button>
      <label htmlFor={id} className="flex items-center justify-center gap-1.5 h-8 text-sm cursor-text">
        <input id={id} aria-label={label} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" className="w-16 bg-transparent text-right font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-ink-muted" placeholder="Any" value={value ? String(value) : ""} onChange={(e) => set(Number(e.target.value.replace(/\D/g, "")))} />
        <span className="text-ink-muted w-16 text-left">{value ? `or more` : "number"}</span>
      </label>
      <button type="button" className={side} onClick={() => set(value + step)} disabled={value >= max} aria-label={`More ${unit}`}>
        <Icon name="plus" className="w-4 h-4" />
      </button>
    </div>
  );
}

type GroupKey = "type" | "place" | "results" | "quality" | "research" | "details";
function Fields({ kinds, presets, defaults, home, countries, initialRegions, allowedCountries, past, sizes, canResearch, offers, problem, state, action, pending }: Parameters<typeof FindBox>[0] & { state: CreateSearchState; action: (fd: FormData) => void; pending: boolean }) {
  const v = state?.values ?? defaults;
  const errors = state?.errors ?? {};
  // Business type.
  const [industry, setIndustry] = useState(presets.some((p) => p.key === v.industry) ? v.industry : "generic");
  const [custom, setCustom] = useState(v.customCategory);
  const [segments, setSegments] = useState<string[]>(v.segments);
  const [keywords, setKeywords] = useState(v.keywords);
  const [browsing, setBrowsing] = useState(false);
  const [field, setField] = useState(BUSINESS_KIND_GROUPS[0].key);
  const [filter, setFilter] = useState("");
  // Location.
  const [country, setCountry] = useState(v.country || "US");
  const [regions, setRegions] = useState<Named[]>(initialRegions);
  const [region, setRegion] = useState(v.region.toUpperCase());
  // Where: a city that was picked, or none, which means the whole state (or country), largest cities first.
  const [place, setPlace] = useState<Suggestion | null>(() => {
    if (!state) return home && home.name === v.city ? home : null;
    return v.scope !== "region" && v.city && v.centerLat && v.centerLon ? { name: v.city, country: v.country, region: v.region || null, population: 0, lat: Number(v.centerLat), lon: Number(v.centerLon) } : null;
  });
  /** What is typed in the city field but not picked from the list. */
  const [typing, setTyping] = useState("");
  /** How far a search of one city reaches. */
  const [reach, setReach] = useState<"city" | "nearby" | "radius">(v.areaMode === "radius" ? "radius" : v.scope === "city" ? "city" : "nearby");
  const [largest, setLargest] = useState<Suggestion[]>([]);
  const [radiusKm, setRadiusKm] = useState(() => nearestChoiceKm(Number(v.radiusKm) || 15, v.country));
  // Results, quality, exclusions.
  const [maxResults, setMaxResults] = useState(() => sizes.find((n) => n >= (Number(v.maxResults) || sizes[0])) ?? sizes[sizes.length - 1]);
  const [minReviews, setMinReviews] = useState(Number(v.minReviews) || 0);
  const [minRating, setMinRating] = useState(Number(v.minRating) || 0);
  const [noChains, setNoChains] = useState(v.excludeChains);
  const [needsWebsite, setNeedsWebsite] = useState(v.requireWebsite);
  const [needsPhone, setNeedsPhone] = useState(v.requirePhone);
  // Research: off unless the person switches it on.
  const [research, setResearch] = useState(Boolean(state) && v.autoInvestigate && canResearch);
  const [researchLimit, setResearchLimit] = useState<number>(() => ([5, 10, 20].includes(Number(v.autoInvestigateLimit)) ? Number(v.autoInvestigateLimit) : state && !v.autoInvestigateLimit ? 0 : 10));
  const [minScore, setMinScore] = useState(v.minLeadScore);
  const [offer, setOffer] = useState(offers.some((o) => o.id === v.offerId) ? v.offerId : (offers[0]?.id ?? "main"));
  const [name, setName] = useState(v.name);

  const firstBad: GroupKey | null = errors.customCategory || errors.industry || errors.segments || errors.keywords ? "type" : errors.city || errors.country || errors.region || errors.radiusKm ? "place" : errors.maxResults ? "results" : errors.minReviews || errors.minRating ? "quality" : errors.autoInvestigateLimit || errors.minLeadScore || errors.lookFor ? "research" : errors.name || errors.offerId ? "details" : null;
  const [open, setOpen] = useState<Set<GroupKey>>(() => new Set<GroupKey>(firstBad ? [firstBad] : ["type", "place"]));
  const toggle = (k: GroupKey) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  useEffect(() => {
    if (country === defaults.country && initialRegions.length) {
      setRegions(initialRegions);
      return;
    }
    let live = true;
    fetch(`/api/regions?country=${encodeURIComponent(country)}`)
      .then((r) => r.json())
      .then((d: { regions: Named[] }) => live && setRegions(d.regions))
      .catch(() => live && setRegions([]));
    return () => {
      live = false;
    };
  }, [country, defaults.country, initialRegions]);
  // The largest places of the chosen country or region: one press fills the city.
  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ country, q: "", limit: "10" });
    if (region) params.set("region", region);
    fetch(`/api/places?${params}`)
      .then((r) => r.json())
      .then((d: { places: Suggestion[] }) => live && setLargest(d.places))
      .catch(() => live && setLargest([]));
    return () => {
      live = false;
    };
  }, [country, region]);

  const preset = presets.find((p) => p.key === industry) ?? null;
  const what = preset ? preset.label.toLowerCase() : custom.trim();
  const typed = (text: string) => {
    setIndustry("generic");
    setSegments([]);
    setCustom(text);
  };
  const choose = (k: BusinessKind) => {
    if (k.preset && presets.some((p) => p.key === k.preset)) {
      setIndustry(k.preset);
      setSegments([]);
      setCustom("");
    } else typed(k.label.toLowerCase());
    setBrowsing(false);
    setFilter("");
  };
  const found = useMemo(() => (filter.trim() ? filterBusinessTypes(filter) : []), [filter]);
  const shownField = BUSINESS_KIND_GROUPS.find((g) => g.key === field) ?? BUSINESS_KIND_GROUPS[0];

  const searched = (place: string) => past.find((p) => p.country === country && same(p.city ?? "", place) && Boolean(what) && same(p.what, what)) ?? null;
  const picked = (p: Suggestion | null) => {
    setPlace(p);
    if (p?.region && regions.some((r) => r.code === p.region)) setRegion(p.region);
  };
  // Without a city the search covers the whole state (or country): it starts in the largest city and goes down the list.
  const whole = !place;
  const start = place ?? largest[0] ?? null;
  const areaMode = place && reach === "radius" ? "radius" : "area";
  const scope = whole ? "region" : reach === "nearby" ? "nearby" : "city";
  const repeat = place ? searched(place.name) : null;
  const countryName = countries.find((c) => c.code === country)?.name ?? country;
  const regionName = (code: string | null) => regions.find((r) => r.code === code)?.name ?? code ?? "";
  const regionWord = REGION_WORD[country] ?? "Region";
  const mayEmail = !allowedCountries.length || allowedCountries.includes(country);
  const distances = distanceChoices(country);
  const areaName = region ? regionName(region) : countryName;

  // What each closed group says.
  const says: Record<GroupKey, string> = {
    type: what ? [what, preset && segments.length ? `${segments.length} sub-categor${segments.length === 1 ? "y" : "ies"}` : null, keywords.trim() ? `name contains “${keywords.trim()}”` : null].filter(Boolean).join(" · ") : "Not chosen",
    place: place ? [[place.name, place.region].filter(Boolean).join(", "), reach === "radius" ? `${distanceText(radiusKm, country)} around the center` : reach === "nearby" ? "and nearby towns" : "this city only"].join(" · ") : `All of ${areaName} · largest cities first`,
    results: `Up to ${maxResults}`,
    quality: [needsWebsite ? "Website" : null, needsPhone ? "Phone" : null, noChains ? "Independent" : null, minReviews ? `at least ${minReviews} reviews` : null, minRating ? `${minRating}+ stars` : null].filter(Boolean).join(" · ") || "None",
    research: research ? `Research ${researchLimit ? `the best ${researchLimit}` : "all"}` : "List only",
    details: [name.trim() || "Automatic name", offers.length > 1 ? offers.find((o) => o.id === offer)?.name : null].filter(Boolean).join(" · "),
  };
  const errorText = errors.form ?? errors.providers ?? null;
  const input = (bad?: string) => `input ${bad ? "border-bad" : ""}`;

  return (
    <form
      action={action}
      noValidate
      onKeyDown={(e) => {
        // Enter in a field never starts the search: only the button does.
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <input type="hidden" name="industry" value={industry} />
      <input type="hidden" name="customCategory" value={preset ? "" : custom} />
      {segments.map((k) => (
        <input key={k} type="hidden" name="segments" value={k} />
      ))}
      <input type="hidden" name="areaMode" value={areaMode} />
      <input type="hidden" name="radiusKm" value={radiusKm} />
      <input type="hidden" name="city" value={start?.name ?? ""} />
      <input type="hidden" name="region" value={(place ? place.region : region) ?? ""} />
      <input type="hidden" name="centerLat" value={start?.lat ?? ""} />
      <input type="hidden" name="centerLon" value={start?.lon ?? ""} />
      <input type="hidden" name="scope" value={scope} />
      <input type="hidden" name="maxResults" value={maxResults} />
      <input type="hidden" name="minReviews" value={minReviews} />
      <input type="hidden" name="minRating" value={minRating} />
      <input type="hidden" name="autoSave" value="on" />
      <input type="hidden" name="autoInvestigate" value={research ? "on" : "off"} />
      <input type="hidden" name="autoInvestigateLimit" value={research && researchLimit ? researchLimit : ""} />
      {(v.providers ?? []).map((k) => (
        <input key={k} type="hidden" name="providers" value={k} />
      ))}
      {offers.length <= 1 && <input type="hidden" name="offerId" value={offers[0]?.id ?? "main"} />}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] items-start">
        <div className="min-w-0 space-y-4">
          {problem && (
            <Callout tone="warn" title="Search is not set up yet">
              {problem}
            </Callout>
          )}
          {errorText && <Callout tone="bad">{errorText}</Callout>}

          <div className="surface divide-y divide-line overflow-hidden">
            <Group icon="search" title="Business type" value={says.type} open={open.has("type")} onToggle={() => toggle("type")} bad={!what}>
              <Row label="Kind of business" htmlFor="businessType" error={errors.customCategory ?? errors.industry}>
                <input id="businessType" className={input(errors.customCategory ?? errors.industry)} value={preset ? preset.label : custom} onChange={(e) => typed(e.target.value)} placeholder="e.g. sign makers" autoComplete="off" maxLength={80} />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {kinds.map((k) => (
                    <button key={k} type="button" onClick={() => typed(k)} className={`chip ${!preset && same(custom, k) ? "chip-active" : ""}`} aria-pressed={!preset && same(custom, k)}>
                      {k}
                    </button>
                  ))}
                  <button type="button" onClick={() => setBrowsing((o) => !o)} aria-expanded={browsing} className="chip !text-accent-text">
                    <Icon name="list" className="w-3.5 h-3.5" /> Categories
                  </button>
                </div>
                {browsing && (
                  <div className="mt-3 rounded-[var(--radius-sm)] border border-line bg-surface-2 p-3" aria-label="Categories">
                    <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Search ${ALL_BUSINESS_TYPE_COUNT} kinds`} aria-label="Search the categories" autoComplete="off" />
                    {filter.trim() ? (
                      <div className="mt-3 max-h-64 overflow-y-auto space-y-3">
                        {found.length === 0 && (
                          <button type="button" className="text-sm font-semibold text-accent-text underline" onClick={() => choose({ label: filter.trim() })}>
                            Use “{filter.trim()}”
                          </button>
                        )}
                        {found.map((f) => (
                          <div key={f.field}>
                            <div className="text-xs font-semibold text-ink-muted mb-1.5">{f.field}</div>
                            <div className="flex flex-wrap gap-1.5">
                              {f.types.map((t) => (
                                <button key={t} type="button" onClick={() => choose({ label: t })} className="chip">
                                  {t}
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
                        <div className="flex sm:flex-col flex-wrap gap-0.5" role="tablist" aria-label="Fields">
                          {BUSINESS_KIND_GROUPS.map((g) => (
                            <button key={g.key} type="button" role="tab" aria-selected={g.key === shownField.key} onClick={() => setField(g.key)} className={`text-left px-3 h-8 rounded-[var(--radius-sm)] text-sm ${g.key === shownField.key ? "bg-accent-soft text-accent-text font-semibold" : "text-ink-muted hover:bg-surface-3"}`}>
                              {g.label}
                            </button>
                          ))}
                        </div>
                        <div className="flex flex-wrap content-start gap-1.5" role="tabpanel" aria-label={shownField.label}>
                          {shownField.kinds.map((k) => {
                            const on = k.preset ? industry === k.preset : !preset && same(custom, k.label);
                            return (
                              <button key={k.label} type="button" onClick={() => choose(k)} className={`chip ${on ? "chip-active" : ""}`}>
                                {k.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Row>
              {preset && preset.segments.length > 0 && (
                <Row label="Sub-categories" error={errors.segments}>
                  <div className="flex flex-wrap gap-1.5 sm:pt-1">
                    {preset.segments.map((s) => {
                      const on = segments.includes(s.key);
                      return (
                        <button key={s.key} type="button" onClick={() => setSegments((cur) => (on ? cur.filter((x) => x !== s.key) : [...cur, s.key]))} className={`chip ${on ? "chip-active" : ""}`} aria-pressed={on}>
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                </Row>
              )}
              <Row label="Name contains" htmlFor="keywords" error={errors.keywords}>
                <input id="keywords" name="keywords" className={input(errors.keywords)} value={keywords} onChange={(e) => setKeywords(e.target.value)} maxLength={200} />
              </Row>
            </Group>

            <Group icon="globe" title="Location" value={says.place} open={open.has("place")} onToggle={() => toggle("place")} bad={!start}>
              <Row label="Country" htmlFor="country" error={errors.country}>
                <select
                  id="country"
                  name="country"
                  className="select"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setRegion("");
                    setPlace(null);
                    setTyping("");
                    setRadiusKm(nearestChoiceKm(radiusKm, e.target.value));
                  }}
                >
                  {countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
                {!mayEmail && (
                  <p className="text-xs text-warn mt-1.5">
                    Emails to {countryName} are blocked by your own limit.{" "}
                    <Link className="underline" href="/settings?tab=sending">
                      Change it
                    </Link>
                  </p>
                )}
              </Row>
              <Row label={regionWord} htmlFor="regionPick">
                <select
                  id="regionPick"
                  className="select"
                  value={region}
                  onChange={(e) => {
                    setRegion(e.target.value);
                    setPlace(null);
                    setTyping("");
                  }}
                  disabled={!regions.length}
                >
                  <option value="">All of {countryName}</option>
                  {regions.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="City" htmlFor="city" error={errors.city ?? (typing.trim() && !place ? "Pick it from the list." : undefined)}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <CitySelect fieldless key={`${country}-${region}-${place?.name ?? ""}`} country={country} region={region || null} defaultValue={place?.name ?? ""} defaultCenter={place} hasError={Boolean(errors.city)} regionLabel={regionName} onPick={picked} onText={setTyping} note={(p) => (searched(p.name) ? `searched ${daysAgo(searched(p.name)!.at)}` : null)} />
                  </div>
                  {place && (
                    <button type="button" className="btn btn-sm shrink-0" onClick={() => { setPlace(null); setTyping(""); }}>
                      Whole {region ? regionWord.toLowerCase() : "country"}
                    </button>
                  )}
                </div>
                {repeat && <p className="text-xs text-ink-muted mt-1.5">Searched {daysAgo(repeat.at)}. Only businesses you do not have yet are added.</p>}
              </Row>
              {place ? (
                <>
                  <Row label="Reach">
                    <Seg
                      label="Reach"
                      value={reach}
                      onChange={setReach}
                      options={[
                        { v: "city", label: "This city" },
                        { v: "nearby", label: "City + nearby" },
                        { v: "radius", label: "By distance" },
                      ]}
                    />
                  </Row>
                  {reach === "radius" && (
                    <Row label="Distance" error={errors.radiusKm}>
                      <Seg label="Distance" value={radiusKm} onChange={setRadiusKm} options={distances.map((d) => ({ v: d.km, label: d.label }))} />
                    </Row>
                  )}
                </>
              ) : (
                <Row label="Covers">
                  <p className="text-sm sm:pt-2">
                    All of {areaName}, largest cities first
                    {largest.length > 0 && <span className="text-ink-muted">: {largest.slice(0, 5).map((p) => p.name).join(", ")}…</span>}
                  </p>
                </Row>
              )}
            </Group>

            <Group icon="list" title="Results" value={says.results} open={open.has("results")} onToggle={() => toggle("results")}>
              <Row label="Businesses at most" error={errors.maxResults}>
                <Seg label="Businesses to find" value={maxResults} onChange={setMaxResults} options={sizes.map((n) => ({ v: n, label: String(n) }))} />
              </Row>
            </Group>

            <Group icon="shield" title="Requirements" value={says.quality} open={open.has("quality")} onToggle={() => toggle("quality")}>
              <input type="hidden" name="requireWebsite" value={needsWebsite ? "on" : "off"} />
              <input type="hidden" name="requirePhone" value={needsPhone ? "on" : "off"} />
              <input type="hidden" name="excludeChains" value={noChains ? "on" : "off"} />
              <Row label="Website">
                <Seg
                  label="Website"
                  value={needsWebsite ? "yes" : "any"}
                  onChange={(x) => setNeedsWebsite(x === "yes")}
                  options={[
                    { v: "any", label: "Any" },
                    { v: "yes", label: "Required" },
                  ]}
                />
              </Row>
              <Row label="Phone number">
                <Seg
                  label="Phone number"
                  value={needsPhone ? "yes" : "any"}
                  onChange={(x) => setNeedsPhone(x === "yes")}
                  options={[
                    { v: "any", label: "Any" },
                    { v: "yes", label: "Required" },
                  ]}
                />
              </Row>
              <Row label="Chains">
                <Seg
                  label="Chains"
                  value={noChains ? "no" : "any"}
                  onChange={(x) => setNoChains(x === "no")}
                  options={[
                    { v: "any", label: "Any" },
                    { v: "no", label: "Independent only" },
                  ]}
                />
              </Row>
              <Row label="Reviews" htmlFor="minReviewsField" error={errors.minReviews}>
                <Stepper id="minReviewsField" label="Minimum number of reviews" unit="reviews" value={minReviews} onChange={setMinReviews} />
              </Row>
              <Row label="Stars" error={errors.minRating}>
                <Seg
                  label="Rating"
                  value={minRating}
                  onChange={setMinRating}
                  options={[
                    { v: 0, label: "Any" },
                    { v: 3.5, label: "3.5+" },
                    { v: 4, label: "4+" },
                    { v: 4.5, label: "4.5+" },
                  ]}
                />
              </Row>
            </Group>

            <Group icon="bolt" title="Research" value={says.research} open={open.has("research")} onToggle={() => toggle("research")}>
              <Row label="After the search">
                <Seg
                  label="After the search"
                  value={research ? "research" : "list"}
                  onChange={(x) => setResearch(x === "research")}
                  disabled={!canResearch}
                  options={[
                    { v: "list", label: "List only" },
                    { v: "research", label: "Research" },
                  ]}
                />
                {!canResearch && <p className="text-xs text-ink-muted mt-1.5">Website reading is not set up.</p>}
              </Row>
              <Row label="How many" error={errors.autoInvestigateLimit}>
                <Seg
                  label="How many to research"
                  value={researchLimit}
                  onChange={setResearchLimit}
                  disabled={!research}
                  options={[
                    { v: 5, label: "Best 5" },
                    { v: 10, label: "Best 10" },
                    { v: 20, label: "Best 20" },
                    { v: 0, label: "All" },
                  ]}
                />
              </Row>
              <Row label="Minimum score" htmlFor="minLeadScore" error={errors.minLeadScore}>
                <input id="minLeadScore" name="minLeadScore" type="number" min={0} max={100} className={`${input(errors.minLeadScore)} !w-24 ${research ? "" : "opacity-50"}`} value={minScore} onChange={(e) => setMinScore(e.target.value)} readOnly={!research} />
              </Row>
              <Row label="Look for" htmlFor="lookFor" error={errors.lookFor}>
                <textarea id="lookFor" name="lookFor" className="textarea" rows={2} maxLength={300} defaultValue={v.lookFor} placeholder="They are hiring. They have more than one site." />
              </Row>
            </Group>

            <Group icon="settings" title="Details" value={says.details} open={open.has("details")} onToggle={() => toggle("details")}>
              <Row label="Search name" htmlFor="searchName" error={errors.name}>
                <input id="searchName" name="name" className={input(errors.name)} value={name} onChange={(e) => setName(e.target.value)} placeholder="Automatic" maxLength={120} />
              </Row>
              {offers.length > 1 && (
                <Row label="Offer" htmlFor="offerId" error={errors.offerId}>
                  <select id="offerId" name="offerId" aria-label="This search is for" className="select" value={offer} onChange={(e) => setOffer(e.target.value)}>
                    {offers.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </Row>
              )}
            </Group>
          </div>
        </div>

        <aside className="lg:sticky lg:top-5 surface p-5" aria-label="Your search">
          <h2 className="text-base font-semibold">Your search</h2>
          {/* How large the search is, in numbers: what one press of the button starts. */}
          <div className="mt-3 grid grid-cols-2 gap-2 text-center" aria-label="Size of the search">
            {(
              [
                [String(maxResults), "businesses at most"],
                [research ? String(Math.min(researchLimit || maxResults, maxResults)) : "0", "researched"],
              ] as const
            ).map(([n, label]) => (
              <div key={label} className="rounded-[var(--radius-sm)] bg-surface-2 border border-line px-2 py-2.5">
                <div className="text-xl font-semibold tabular-nums leading-none">{n}</div>
                <div className="text-[0.7rem] text-ink-muted mt-1 leading-tight">{label}</div>
              </div>
            ))}
          </div>
          <dl className="mt-3 text-sm divide-y divide-line">
            {(
              [
                ["Business type", "type"],
                ["Location", "place"],
                ["Requirements", "quality"],
                ["Research", "research"],
              ] as const
            ).map(([label, k]) => (
              <div key={k} className="py-2.5">
                <dt className="text-xs text-ink-muted">{label}</dt>
                <dd className={`mt-0.5 ${(k === "type" && !what) || (k === "place" && !start) ? "text-ink-faint" : "font-semibold"}`}>{says[k]}</dd>
              </div>
            ))}
          </dl>
          <button type="submit" className="btn btn-primary btn-lg w-full justify-center mt-4" disabled={pending || Boolean(problem) || !what || !start} aria-busy={pending}>
            {pending ? <Icon name="refresh" className="animate-spin" /> : <Icon name="search" />} {pending ? "Starting…" : "Find businesses"}
          </button>
          <Link href="/searches" className="btn btn-ghost w-full justify-center mt-1">
            Cancel
          </Link>
        </aside>
      </div>
    </form>
  );
}
