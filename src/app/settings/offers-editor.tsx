"use client";

/**
 * The other things a seller offers, beside the main offer of the profile (decision D76). Each has a name of
 * its own and is described the way the main one is; a search is started for one of them. Everything is handed
 * to the form as one hidden field, so it is saved with the rest of the step.
 */
import { useState } from "react";
import { FIRST_STEPS, FIRST_STEP_KEYS } from "@/lib/seller";
import { MAX_OFFERS, OFFER_KINDS, OFFER_KIND_LABEL, OFFER_NAME_MAX, type Offer } from "@/lib/offers";

const blank = (): Offer => ({ id: `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: "", offer: "", result: "", kind: "", firstStep: "", fitSigns: "", proof: "" });

export function OffersEditor({ initial }: { initial: Offer[] }) {
  const [offers, setOffers] = useState<Offer[]>(initial);
  const [open, setOpen] = useState<string | null>(null);
  const set = (id: string, patch: Partial<Offer>) => setOffers((list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const add = () => {
    const o = blank();
    setOffers((list) => [...list, o]);
    setOpen(o.id);
  };
  return (
    <div id="offers">
      <input type="hidden" name="offers" value={JSON.stringify(offers)} />
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-medium text-ink">Other things you sell</h3>
        <span className="text-xs text-ink-faint">optional</span>
      </div>
      <p className="text-xs text-ink-muted mt-1 leading-relaxed">Add one for each separate product or service. When you start a search you choose which one it is for: the research and the emails for those businesses are then about that offer.</p>
      <ul className="mt-3 space-y-2">
        {offers.map((o, i) => {
          const isOpen = open === o.id;
          const n = i + 1;
          return (
            <li key={o.id} className="rounded-[var(--radius-sm)] border border-line">
              <div className="flex items-center gap-2 px-3.5 py-2.5">
                <button type="button" className="flex-1 min-w-0 text-left" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : o.id)}>
                  <span className="block text-sm font-medium text-ink truncate">{o.name.trim() || `Offer ${n} (no name yet)`}</span>
                  {!isOpen && <span className="block text-xs text-ink-muted truncate">{o.offer.trim() || "Not described yet"}</span>}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(isOpen ? null : o.id)}>
                  {isOpen ? "Close" : "Edit"}
                </button>
                <button type="button" className="btn btn-sm btn-ghost" aria-label={`Remove ${o.name.trim() || `offer ${n}`}`} onClick={() => setOffers((list) => list.filter((x) => x.id !== o.id))}>
                  Remove
                </button>
              </div>
              {isOpen && (
                <div className="space-y-4 border-t border-line px-3.5 py-4">
                  <div>
                    <label className="label" htmlFor={`offerName-${o.id}`}>
                      Name
                    </label>
                    <input id={`offerName-${o.id}`} className="input" value={o.name} maxLength={OFFER_NAME_MAX} placeholder="Website care plan" onChange={(e) => set(o.id, { name: e.target.value })} />
                    <p className="text-xs text-ink-muted mt-1">Only you see it: it is how you pick this offer when you start a search.</p>
                  </div>
                  <div>
                    <label className="label" htmlFor={`offerText-${o.id}`}>
                      What is it?
                    </label>
                    <textarea id={`offerText-${o.id}`} className="textarea" rows={3} value={o.offer} maxLength={600} placeholder="A monthly plan: we keep your website updated, backed up and fast, and make small changes within a day." onChange={(e) => set(o.id, { offer: e.target.value })} />
                  </div>
                  <div>
                    <label className="label" htmlFor={`offerResult-${o.id}`}>
                      What does the customer get out of it?
                    </label>
                    <textarea id={`offerResult-${o.id}`} className="textarea" rows={2} value={o.result} maxLength={600} placeholder="A website that never goes down, and nobody on the team has to look after it." onChange={(e) => set(o.id, { result: e.target.value })} />
                  </div>
                  <div className="grid md:grid-cols-2 gap-4">
                    <div>
                      <label className="label" htmlFor={`offerKind-${o.id}`}>
                        What kind of thing is it?
                      </label>
                      <select id={`offerKind-${o.id}`} className="select" value={o.kind} onChange={(e) => set(o.id, { kind: e.target.value as Offer["kind"] })}>
                        <option value="">Not said</option>
                        {OFFER_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {OFFER_KIND_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="label" htmlFor={`offerStep-${o.id}`}>
                        What should the first email offer?
                      </label>
                      <select id={`offerStep-${o.id}`} className="select" value={o.firstStep} onChange={(e) => set(o.id, { firstStep: e.target.value as Offer["firstStep"] })}>
                        <option value="">The same as my main offer</option>
                        {FIRST_STEP_KEYS.map((k) => (
                          <option key={k} value={k}>
                            {FIRST_STEPS[k].label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="label" htmlFor={`offerSigns-${o.id}`}>
                      What shows that a business needs this? <span className="font-normal text-ink-faint">(optional)</span>
                    </label>
                    <textarea id={`offerSigns-${o.id}`} className="textarea" rows={2} value={o.fitSigns} maxLength={600} placeholder="The website shows an old copyright year. Pages load slowly or are not secure." onChange={(e) => set(o.id, { fitSigns: e.target.value })} />
                  </div>
                  <div>
                    <label className="label" htmlFor={`offerProof-${o.id}`}>
                      Results you can back up <span className="font-normal text-ink-faint">(optional)</span>
                    </label>
                    <textarea id={`offerProof-${o.id}`} className="textarea" rows={2} value={o.proof} maxLength={800} placeholder="We look after the websites of twelve dental practices." onChange={(e) => set(o.id, { proof: e.target.value })} />
                    <p className="text-xs text-ink-muted mt-1">Only what is true. Nothing else is ever claimed about your past work.</p>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {offers.length < MAX_OFFERS && (
        <button type="button" className="btn btn-sm mt-3" onClick={add}>
          Add another offer
        </button>
      )}
    </div>
  );
}
