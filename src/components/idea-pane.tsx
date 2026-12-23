/**
 * The review pane of the idea-first flow: the one screen where a seller decides "would I put my name on this?"
 *
 * Top to bottom: who and where, the idea as an action, what the business itself says (with the page and the
 * day it was read), a small example of the work, the offer it rests on, and what is not known. Contact and
 * permission are shown as their own answers. Nothing here is executable: the example is typed text.
 */
import type { ReactNode } from "react";
import { Badge, Icon, fmtDate } from "@/components/ui";
import type { Assessment, IdeaData, IdeaExample } from "@/lib/ideas/types";

export interface PaneQuote {
  quote: string;
  url: string;
  readAt: string | null;
}

const ROUTE: Record<Assessment["route"], { label: string; tone: "ok" | "warn" | "neutral" | "bad" }> = {
  published: { label: "Email published on their site", tone: "ok" },
  known: { label: "Email added by you", tone: "ok" },
  missing: { label: "No usable email found", tone: "warn" },
  unusable: { label: "Email cannot receive mail", tone: "bad" },
};
const VERIFICATION: Record<Assessment["verification"], string> = { unchecked: "Address not checked", valid: "Its domain accepts mail", invalid: "Its domain does not accept mail", accept_all: "Domain accepts anything: not proof of an inbox", unknown: "Could not be checked" };
const PERMISSION: Record<Assessment["permission"], { label: string; tone: "neutral" | "bad" | "ok" }> = { unknown: { label: "Permission to write: not decided", tone: "neutral" }, allowed: { label: "May be written to", tone: "ok" }, blocked: { label: "On your do-not-contact list", tone: "bad" } };

/** Contact and permission, each on its own: an address is not permission, and no address is not a bad fit. */
export function StatusChips({ a }: { a: Assessment }) {
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Contact and permission">
      <li>
        <Badge tone={ROUTE[a.route].tone}>{ROUTE[a.route].label}</Badge>
      </li>
      {a.route !== "missing" && (
        <li>
          <Badge tone="neutral">{VERIFICATION[a.verification]}</Badge>
        </li>
      )}
      <li>
        <Badge tone={PERMISSION[a.permission].tone}>{PERMISSION[a.permission].label}</Badge>
      </li>
    </ul>
  );
}

const KIND_LABEL: Record<IdeaExample["kind"], string> = { form_outline: "Form sketch", checklist: "Checklist", worked_example: "Worked example", routing_rule: "Routing rule", paragraph: "First lines" };

/** The small example of the work, drawn from typed lines. A sample value is said to be one. */
export function ExampleBlock({ example }: { example: IdeaExample }) {
  const isForm = example.kind === "form_outline" || example.kind === "checklist";
  return (
    <figure className="rounded-[var(--radius)] border border-line bg-surface-2 p-4">
      <figcaption className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-muted mb-2.5">
        <Icon name={isForm ? "list" : "note"} className="w-3.5 h-3.5" />
        <span>{KIND_LABEL[example.kind]}: a small example of the work</span>
      </figcaption>
      <ul className="space-y-1.5">
        {example.lines.map((line, i) => (
          <li key={i} className={isForm ? "rounded-[var(--radius-sm)] border border-line bg-surface px-3 py-2 text-[0.94rem] text-ink" : "text-[0.94rem] text-ink leading-relaxed"}>
            {line}
          </li>
        ))}
      </ul>
      {example.hasSampleValues && <p className="hint mt-2.5">Values in this example that are not in their own words are samples, made up to show the shape.</p>}
    </figure>
  );
}

const REASON: Record<string, string> = {
  already_offered: "Already offered: their pages show they have this.",
  conflicted: "Their pages say two things that do not fit together.",
  stale_event: "The dated reason has passed.",
  timing_unsupported: "The reason for writing now is not on their pages.",
  outside_offer: "Not something your offer says you do.",
  invented_need: "It rests on a need their pages do not state.",
  invented_urgency: "It rests on urgency their pages do not state.",
  wrong_arithmetic: "The example's sum does not add up.",
  no_evidence: "Nothing on their pages supports it.",
  near_copy: "The same idea already stands for another business.",
  name_swap: "It would read the same with any business's name on it.",
  no_example: "No usable example of the work.",
  thin_profile: "Too little about the business could be verified.",
  low_confidence: "The evidence is too weak to build an email on.",
  single_fact: "It rests on a single sentence of theirs.",
  industry_level: "True of the whole trade, not of this business.",
  thin_example: "The example is too thin to be useful as it stands.",
  unknown_citation: "It cited something that is not on record.",
  no_email: "No usable email address was found.",
  thin_evidence: "Too little about the business could be verified.",
};
export const reasonText = (code: string): string => REASON[code.replace(/^rule:/, "")] ?? code.replace(/^rule:/, "").replace(/_/g, " ");

export function Quotes({ quotes, label = "What they say" }: { quotes: PaneQuote[]; label?: string }) {
  if (!quotes.length) return null;
  return (
    <section aria-label={label}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint mb-2">{label}</h3>
      <ul className="space-y-2.5">
        {quotes.map((q, i) => {
          let path = q.url;
          try {
            const u = new URL(q.url);
            path = `${u.hostname}${u.pathname === "/" ? "" : u.pathname}`;
          } catch {}
          return (
            <li key={i} className="border-l-[3px] border-accent/60 pl-3.5">
              <blockquote className="text-[1rem] leading-relaxed text-ink">
                <mark className="bg-accent-soft text-ink rounded-sm px-0.5">“{q.quote}”</mark>
              </blockquote>
              <p className="mt-1 text-xs text-ink-faint flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <a href={q.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-ink-muted hover:text-ink break-all">
                  <Icon name="external" className="w-3 h-3 shrink-0" />
                  {path}
                </a>
                {q.readAt && <span>read {fmtDate(q.readAt)}</span>}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function IdeaPane({ business, where, title, idea, quotes, contrary, assessment, offer, actions, note, fictional = false }: { business: string; where: string | null; title: string; idea: IdeaData; quotes: PaneQuote[]; contrary: PaneQuote[]; assessment: Assessment | null; offer: string | null; actions?: ReactNode; note?: ReactNode; fictional?: boolean }) {
  return (
    <article className="surface p-5 md:p-7 max-w-[760px] min-w-0" aria-labelledby="idea-title">
      <header className="mb-5">
        <p className="text-sm text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-semibold text-ink">{business}</span>
          {where && <span>· {where}</span>}
          {fictional && <Badge tone="warn">Fictional example</Badge>}
        </p>
        <h2 id="idea-title" className="font-serif text-[1.45rem] md:text-[1.7rem] leading-tight mt-1.5 text-ink">
          {title}
        </h2>
        {!idea.eligible && <p className="mt-2 text-sm text-warn">{idea.reasonCodes.map(reasonText).slice(0, 2).join(" ")}</p>}
      </header>
      <div className="space-y-5">
        <Quotes quotes={quotes} />
        {contrary.length > 0 && <Quotes quotes={contrary} label={idea.reasonCodes.includes("already_offered") ? "Already offered" : "What speaks against it"} />}
        {idea.example.lines.length > 0 && <ExampleBlock example={idea.example} />}
        <section aria-label="What you could do">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint mb-1.5">What you could do</h3>
          <p className="text-[0.97rem] leading-relaxed text-ink">{idea.possibleUse}</p>
          {offer && (
            <p className="mt-1.5 text-sm text-ink-muted">
              Rests on your offer: <span className="italic">“{idea.capability || offer}”</span>
            </p>
          )}
          {idea.possibleNextStep && <p className="mt-1 text-sm text-ink-muted">Next step you would offer: {idea.possibleNextStep}.</p>}
        </section>
        <section aria-label="What we don't know" className="rounded-[var(--radius)] border border-line px-4 py-3">
          <h3 className="text-sm font-semibold text-ink flex items-center gap-1.5">
            <Icon name="info" className="w-4 h-4 text-ink-faint" />
            What we don’t know
          </h3>
          {idea.unknowns.length ? (
            <ul className="mt-1.5 list-disc pl-5 text-sm text-ink-muted space-y-0.5">
              {idea.unknowns.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-ink-muted">How they handle this today, and whether they would want it.</p>
          )}
          {idea.contraryNote && !contrary.length && <p className="mt-1.5 text-sm text-ink-muted">It may be unnecessary: {idea.contraryNote}</p>}
        </section>
        {assessment && <StatusChips a={assessment} />}
        {note}
      </div>
      {actions && <footer className="mt-6 pt-4 border-t border-line">{actions}</footer>}
    </article>
  );
}
