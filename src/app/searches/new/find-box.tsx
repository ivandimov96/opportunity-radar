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
import { CitySelect, fmtPop, type Suggestion } from "./city-select";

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

export function FindBox(props: { kinds: string[]; presets: Preset[]; defaults: RawSearchValues; home: Suggestion | null; countries: Named[]; initialRegions: Named[]; allowedCountries: string[]; past: PastSearch[]; /** The numbers of businesses one search may list. */ sizes: number[]; /** Website reading is set up, so research can run. */ canResearch: boolean; /** The profile's signs of a good fit, one sentence each: the fit check starts from them. */ signs: string[]; offers: { id: string; name: string }[]; /** Why no search can run here, when none can. */ problem: string | null }) {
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
      <div hidden={!open} className="px-5 pb-5 pt-1 space-y-4">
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

/** One choice out of a few: buttons joined into one control. */
function Seg<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={`inline-flex flex-wrap rounded-[var(--radius-sm)] border border-line-strong overflow-hidden ${disabled ? "opacity-50" : ""}`}>
      {options.map((o, i) => {
        const on = o.v === value;
        return (
          <button key={String(o.v)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.v)} className={`h-9 px-3.5 text-sm tabular-nums ${i ? "border-l border-line-strong" : ""} ${on ? "bg-accent text-[var(--accent-fg)] font-semibold" : "bg-surface text-ink-muted hover:bg-surface-2"}`}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** On or off, sent as "on" / "off". */
function Switch({ name, label, checked, onChange }: { name: string; label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <>
      <input type="hidden" name={name} value={checked ? "on" : "off"} />
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className={`relative w-10 h-6 rounded-full transition-colors mt-1.5 ${checked ? "bg-accent" : "bg-line-strong"}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${checked ? "translate-x-4" : ""}`} />
      </button>
    </>
  );
}

type GroupKey = "type" | "place" | "results" | "quality" | "leave" | "fit" | "research" | "details";
/** A search checks at most this many websites for each business asked for (src/lib/discovery/engine.ts). */
const FIT_CHECKS = (wanted: number) => Math.min(wanted * 3, 90);
const parseLines = (json: string): { text: string; must: boolean }[] | null => {
  try {
    const list = JSON.parse(json) as { text: string; must: boolean }[];
    return Array.isArray(list) ? list.map((c) => ({ text: String(c.text ?? ""), must: Boolean(c.must) })) : null;
  } catch {
    return null;
  }
};

function Fields({ kinds, presets, defaults, home, countries, initialRegions, allowedCountries, past, sizes, canResearch, signs, offers, problem, state, action, pending }: Parameters<typeof FindBox>[0] & { state: CreateSearchState; action: (fd: FormData) => void; pending: boolean }) {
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
  const [city, setCity] = useState(v.city);
  const [center, setCenter] = useState<Suggestion | null>(!state && home && home.name === v.city ? home : null);
  const [nonce, setNonce] = useState(0);
  const [largest, setLargest] = useState<Suggestion[]>([]);
  const [more, setMore] = useState<Suggestion[]>([]);
  const [areaMode, setAreaMode] = useState<"area" | "radius">(v.areaMode);
  const [radiusKm, setRadiusKm] = useState(() => nearestChoiceKm(Number(v.radiusKm) || 15, v.country));
  // Results, quality, exclusions.
  const [maxResults, setMaxResults] = useState(() => sizes.find((n) => n >= (Number(v.maxResults) || sizes[0])) ?? sizes[sizes.length - 1]);
  const [minReviews, setMinReviews] = useState(Number(v.minReviews) || 0);
  const [minRating, setMinRating] = useState(Number(v.minRating) || 0);
  const [noChains, setNoChains] = useState(v.excludeChains);
  const [needsWebsite, setNeedsWebsite] = useState(v.requireWebsite);
  const [needsPhone, setNeedsPhone] = useState(v.requirePhone);
  // Fit check: off unless the person switches it on; its lines start from the profile.
  const [fitCheck, setFitCheck] = useState(Boolean(state) && v.fitCheck && canResearch);
  const [lines, setLines] = useState<{ text: string; must: boolean }[]>(() => (state && v.criteria ? parseLines(v.criteria) : null) ?? signs.slice(0, 6).map((text) => ({ text, must: false })));
  const kept = lines.filter((l) => l.text.trim());
  // Research: off unless the person switches it on.
  const [research, setResearch] = useState(Boolean(state) && v.autoInvestigate && canResearch);
  const [researchLimit, setResearchLimit] = useState<number>(() => ([5, 10, 20].includes(Number(v.autoInvestigateLimit)) ? Number(v.autoInvestigateLimit) : state && !v.autoInvestigateLimit ? 0 : 10));
  const [minScore, setMinScore] = useState(v.minLeadScore);
  const [offer, setOffer] = useState(offers.some((o) => o.id === v.offerId) ? v.offerId : (offers[0]?.id ?? "main"));
  const [name, setName] = useState(v.name);

  const firstBad: GroupKey | null = errors.customCategory || errors.industry || errors.segments || errors.keywords ? "type" : errors.city || errors.country || errors.region || errors.radiusKm ? "place" : errors.maxResults ? "results" : errors.minReviews || errors.minRating ? "quality" : errors.criteria ? "fit" : errors.autoInvestigateLimit || errors.minLeadScore || errors.lookFor ? "research" : errors.name || errors.offerId ? "details" : null;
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
  const repeat = city.trim() ? searched(city) : null;
  const picked = (place: Suggestion | null) => {
    setCenter(place);
    if (!place) return;
    setCity(place.name);
    if (place.region && regions.some((r) => r.code === place.region)) setRegion(place.region);
  };
  const press = (place: Suggestion) => {
    picked(place);
    setNonce((n) => n + 1);
  };
  const extras = more.filter((p) => !same(p.name, city));
  const toggleMore = (p: Suggestion) => setMore((cur) => (cur.some((x) => x.name === p.name) ? cur.filter((x) => x.name !== p.name) : cur.length >= 9 ? cur : [...cur, p]));
  const countryName = countries.find((c) => c.code === country)?.name ?? country;
  const regionName = (code: string | null) => regions.find((r) => r.code === code)?.name ?? code ?? "";
  const regionWord = REGION_WORD[country] ?? "Region";
  const mayEmail = !allowedCountries.length || allowedCountries.includes(country);
  const distances = distanceChoices(country);

  // What each closed group says.
  const says: Record<GroupKey, string> = {
    type: what ? [what, preset && segments.length ? `${segments.length} sub-categor${segments.length === 1 ? "y" : "ies"}` : null, keywords.trim() ? `name contains “${keywords.trim()}”` : null].filter(Boolean).join(" · ") : "Not chosen",
    place: city.trim() ? [[city.trim(), region || null].filter(Boolean).join(", "), areaMode === "radius" ? `${distanceText(radiusKm, country)} around the center` : "whole city", extras.length ? `+ ${extras.length} more` : null].filter(Boolean).join(" · ") : `${countryName} · no city chosen`,
    results: `Up to ${maxResults}${extras.length ? " in each city" : ""}`,
    quality: [minReviews ? `${minReviews}+ reviews` : null, minRating ? `${minRating}★ or better` : null].filter(Boolean).join(" · ") || "Any",
    leave: [noChains ? "chains" : null, needsWebsite ? "no website" : null, needsPhone ? "no phone" : null].filter(Boolean).join(", ") || "Nothing",
    fit: fitCheck ? [`Only those that fit`, kept.length ? `${kept.filter((l) => l.must).length} required, ${kept.filter((l) => !l.must).length} wished for` : null].filter(Boolean).join(" · ") : "Off",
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
      <input type="hidden" name="moreCities" value={JSON.stringify(extras.map((p) => ({ name: p.name, region: p.region, lat: p.lat, lon: p.lon })))} />
      <input type="hidden" name="maxResults" value={maxResults} />
      <input type="hidden" name="minReviews" value={minReviews} />
      <input type="hidden" name="minRating" value={minRating} />
      <input type="hidden" name="autoSave" value="on" />
      <input type="hidden" name="criteria" value={fitCheck ? JSON.stringify(kept.map((l) => ({ text: l.text.trim(), must: l.must }))) : ""} />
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

            <Group icon="globe" title="Location" value={says.place} open={open.has("place")} onToggle={() => toggle("place")} bad={!city.trim()}>
              <Row label="Country" htmlFor="country" error={errors.country}>
                <select
                  id="country"
                  name="country"
                  className="select"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setRegion("");
                    setCity("");
                    setCenter(null);
                    setMore([]);
                    setRadiusKm(nearestChoiceKm(radiusKm, e.target.value));
                    setNonce((n) => n + 1);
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
              <Row label={regionWord} htmlFor="region" error={errors.region}>
                <select
                  id="region"
                  name="region"
                  className="select"
                  value={region}
                  onChange={(e) => {
                    setRegion(e.target.value);
                    setCity("");
                    setCenter(null);
                    setNonce((n) => n + 1);
                  }}
                  disabled={!regions.length}
                >
                  <option value="">Any</option>
                  {regions.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </Row>
              <Row label="City" htmlFor="city" error={errors.city ?? (city.trim() && !center ? "Pick it from the list." : undefined)}>
                <CitySelect key={`${country}-${region}-${nonce}-${state ? v.city : ""}`} country={country} region={region || null} defaultValue={city} defaultCenter={center} hasError={Boolean(errors.city)} regionLabel={regionName} onPick={picked} onText={setCity} note={(p) => (searched(p.name) ? `searched ${daysAgo(searched(p.name)!.at)}` : null)} />
                <div className="mt-2 flex flex-wrap gap-1.5 min-h-[1.95rem]" aria-label="Largest cities">
                  {largest.slice(0, 6).map((p) => {
                    const done = searched(p.name);
                    return (
                      <button key={`${p.name}-${p.region}`} type="button" onClick={() => press(p)} className={`chip ${same(city, p.name) ? "chip-active" : ""}`} aria-pressed={same(city, p.name)} title={done ? `Searched ${daysAgo(done.at)}${done.created != null ? `: ${done.created} added` : ""}` : `About ${fmtPop(p.population)} people`}>
                        {done && <Icon name="check" className="w-3 h-3 text-ok" />} {p.name}
                      </button>
                    );
                  })}
                </div>
                {repeat && <p className="text-xs text-ink-muted mt-1.5">Searched {daysAgo(repeat.at)}. Only businesses you do not have yet are added.</p>}
              </Row>
              <Row label="Area">
                <Seg
                  label="Area"
                  value={areaMode}
                  onChange={setAreaMode}
                  options={[
                    { v: "area", label: "Whole city" },
                    { v: "radius", label: "Around the center" },
                  ]}
                />
              </Row>
              <Row label="Distance" error={errors.radiusKm}>
                <Seg label="Distance" value={radiusKm} onChange={setRadiusKm} disabled={areaMode !== "radius"} options={distances.map((d) => ({ v: d.km, label: d.label }))} />
              </Row>
              <Row label="More cities">
                <div className="flex flex-wrap gap-1.5 sm:pt-1 min-h-[1.95rem]" aria-label="Also search">
                  {largest
                    .filter((p) => !same(p.name, city))
                    .map((p) => {
                      const on = more.some((x) => x.name === p.name);
                      return (
                        <button key={`${p.name}-${p.region}`} type="button" disabled={!city.trim()} onClick={() => toggleMore(p)} className={`chip ${on ? "chip-active" : ""} ${city.trim() ? "" : "opacity-50"}`} aria-pressed={on}>
                          <Icon name={on ? "check" : "plus"} className="w-3 h-3" /> {p.name}
                        </button>
                      );
                    })}
                </div>
              </Row>
            </Group>

            <Group icon="list" title="Results" value={says.results} open={open.has("results")} onToggle={() => toggle("results")}>
              <Row label="Businesses to find" error={errors.maxResults}>
                <Seg label="Businesses to find" value={maxResults} onChange={setMaxResults} options={sizes.map((n) => ({ v: n, label: String(n) }))} />
              </Row>
            </Group>

            <Group icon="sparkles" title="Quality" value={says.quality} open={open.has("quality")} onToggle={() => toggle("quality")}>
              <Row label="Reviews" error={errors.minReviews}>
                <Seg
                  label="Reviews"
                  value={minReviews}
                  onChange={setMinReviews}
                  options={[
                    { v: 0, label: "Any" },
                    { v: 5, label: "5+" },
                    { v: 20, label: "20+" },
                    { v: 50, label: "50+" },
                  ]}
                />
              </Row>
              <Row label="Rating" error={errors.minRating}>
                <Seg
                  label="Rating"
                  value={minRating}
                  onChange={setMinRating}
                  options={[
                    { v: 0, label: "Any" },
                    { v: 3.5, label: "3.5★+" },
                    { v: 4, label: "4★+" },
                    { v: 4.5, label: "4.5★+" },
                  ]}
                />
              </Row>
            </Group>

            <Group icon="minus" title="Leave out" value={says.leave} open={open.has("leave")} onToggle={() => toggle("leave")}>
              <Row label="Chains">
                <Switch name="excludeChains" label="Leave out chains and franchises" checked={noChains} onChange={setNoChains} />
              </Row>
              <Row label="No website">
                <Switch name="requireWebsite" label="Leave out businesses without a website" checked={needsWebsite} onChange={setNeedsWebsite} />
              </Row>
              <Row label="No phone number">
                <Switch name="requirePhone" label="Leave out businesses without a phone number" checked={needsPhone} onChange={setNeedsPhone} />
              </Row>
            </Group>

            <Group icon="target" title="Fit check" value={says.fit} open={open.has("fit")} onToggle={() => toggle("fit")}>
              <Row label="Only those that fit">
                <Switch name="fitCheck" label="Count only businesses that fit" checked={fitCheck} onChange={(on) => canResearch && setFitCheck(on)} />
                {!canResearch && <p className="text-xs text-ink-muted mt-1.5">Website reading is not set up.</p>}
                {fitCheck && <p className="text-xs text-ink-muted mt-1.5">Reads up to {FIT_CHECKS(maxResults)} websites to find {maxResults} that fit.</p>}
              </Row>
              <Row label="Always checked">
                <p className="text-sm sm:pt-2">Is {what || "the kind of business you chose"} · has its own website</p>
              </Row>
              <Row label="Your criteria" error={errors.criteria}>
                <div className={`space-y-2 ${fitCheck ? "" : "opacity-50"}`}>
                  {lines.map((l, i) => (
                    <div key={i} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                      <input className="input min-w-0 flex-1" value={l.text} maxLength={160} disabled={!fitCheck} aria-label={`Criterion ${i + 1}`} placeholder="e.g. They are hiring" onChange={(e) => setLines((cur) => cur.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))} />
                      <Seg
                        label={`Criterion ${i + 1} is`}
                        value={l.must ? "must" : "wish"}
                        disabled={!fitCheck}
                        onChange={(x) => setLines((cur) => cur.map((c, k) => (k === i ? { ...c, must: x === "must" } : c)))}
                        options={[
                          { v: "must", label: "Required" },
                          { v: "wish", label: "Wished for" },
                        ]}
                      />
                      <button type="button" disabled={!fitCheck} onClick={() => setLines((cur) => cur.filter((_, k) => k !== i))} className="w-9 h-9 grid place-items-center rounded-[var(--radius-sm)] text-ink-faint hover:text-ink hover:bg-surface-2" aria-label={`Remove criterion ${i + 1}`}>
                        <Icon name="x" className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  {lines.length < 6 && (
                    <button type="button" disabled={!fitCheck} onClick={() => setLines((cur) => [...cur, { text: "", must: false }])} className="chip !text-accent-text">
                      <Icon name="plus" className="w-3.5 h-3.5" /> Add
                    </button>
                  )}
                </div>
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
          <dl className="mt-3 text-sm divide-y divide-line">
            {(
              [
                ["Business type", "type"],
                ["Location", "place"],
                ["Results", "results"],
                ["Quality", "quality"],
                ["Leave out", "leave"],
                ["Fit check", "fit"],
                ["Research", "research"],
              ] as const
            ).map(([label, k]) => (
              <div key={k} className="py-2.5">
                <dt className="text-xs text-ink-muted">{label}</dt>
                <dd className={`mt-0.5 ${(k === "type" && !what) || (k === "place" && !city.trim()) ? "text-ink-faint" : "font-semibold"}`}>{says[k]}</dd>
              </div>
            ))}
          </dl>
          <button type="submit" className="btn btn-primary btn-lg w-full justify-center mt-4" disabled={pending || Boolean(problem) || !what || !city.trim()} aria-busy={pending}>
            {pending ? <Icon name="refresh" className="animate-spin" /> : <Icon name="search" />} {pending ? "Starting…" : extras.length ? `Find in ${extras.length + 1} cities` : "Find businesses"}
          </button>
          <Link href="/searches" className="btn btn-ghost w-full justify-center mt-2">
            Cancel
          </Link>
        </aside>
      </div>
    </form>
  );
}
