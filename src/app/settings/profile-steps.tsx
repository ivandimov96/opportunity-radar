/**
 * The profile, step by step: who is writing, what they sell, who they sell to, and the finishing touches.
 * The same fields are shown in two places, so they live here once:
 *  - the first-run setup a new account goes through (`/setup`);
 *  - Settings, Your details, where they are changed later.
 * A step is a few fields inside a form the caller provides (it decides where saving leads).
 */
import type { AppSettings } from "@/lib/settings";
import { missingSenderDetails, saysEnough } from "@/lib/settings";
import { fieldLimits, PROFILE_RULES } from "@/lib/profile-rules";
import { FIRST_STEPS, FIRST_STEP_KEYS, sellerOf } from "@/lib/seller";
import { signatureBlock, signatureLines } from "@/lib/outreach/drafts";
import { AddressFields } from "./address-fields";
import { AudienceEditor } from "./audience-editor";
import { ProfessionPicker } from "./profession-picker";
import { OffersEditor } from "./offers-editor";
import { FitSignsPicker } from "./fit-signs-picker";
import { suggestedSigns } from "@/lib/fit-signs";
import { OFFER_KINDS, OFFER_KIND_LABEL, OFFER_NAME_MAX } from "@/lib/offers";
import { Field as FormField } from "./parts";

export const PROFILE_STEPS = ["you", "offer", "audience", "extras"] as const;
export type ProfileStep = (typeof PROFILE_STEPS)[number];

/** The question a step asks, and one line on why. */
export const PROFILE_STEP_TEXT: Record<ProfileStep, [string, string]> = {
  you: ["Who is writing?", "Your emails are signed with your name. The address is kept on file and is not put in your emails."],
  offer: ["What do you sell?", "Two sentences are enough. They decide what your emails say and which businesses are worth writing to."],
  audience: ["Who do you sell to?", "Pick the kinds of business and where they are. Your searches are made from this."],
  extras: ["Finishing touches", "All optional. Each one makes your emails a little more yours."],
};
/** The cards of the settings a step saves. */
export const PROFILE_STEP_SECTIONS: Record<ProfileStep, string[]> = { you: ["sender", "signature"], offer: ["offer"], audience: ["audience", "fit"], extras: ["tone"] };

/** Whether each step has what it needs. The first three are needed; the last is optional. */
export function profileStepDone(s: AppSettings): Record<ProfileStep, boolean> {
  return {
    you: missingSenderDetails(s).length === 0,
    offer: saysEnough(s.offer) && saysEnough(s.offerResult),
    audience: s.targetKinds.length > 0 && s.targetPlaces.length > 0,
    extras: Boolean(s.bookingLink || s.proofPoints || s.voiceSamples),
  };
}

/**
 * What makes a business worth writing to: ready-made signs to tick, and the seller's own. The research checks
 * every website for them. Nothing has to be ticked. `withExamples` adds "customers you already have" (Settings).
 */
export function FitFields({ s, withExamples = false }: { s: AppSettings; withExamples?: boolean }) {
  return (
    <>
      <div>
        {withExamples && (
          <>
            <div className="block text-sm font-medium text-ink mb-1">
              What makes a business worth writing to? <span className="text-xs font-normal text-ink-faint">optional</span>
            </div>
            <p className="text-xs text-ink-muted mb-2.5">Tick what fits. Each website is checked for it, and the email starts from what was found.</p>
          </>
        )}
        <FitSignsPicker initial={s.fitSigns} suggestions={suggestedSigns(s.profession, s.offerKind)} />
      </div>
      {withExamples && (
        <div>
          <label htmlFor="exampleCustomers" className="block text-sm font-medium text-ink mb-1">
            Customers you already have <span className="text-xs font-normal text-ink-faint">optional</span>
          </label>
          <p className="text-xs text-ink-muted mb-2">Two or three, by name or by kind. They show what a good customer looks like; they are never mentioned in an email.</p>
          <textarea id="exampleCustomers" className="textarea" name="exampleCustomers" maxLength={300} rows={2} defaultValue={s.exampleCustomers} placeholder="A dental practice with four chairs. Two family-run garages." />
        </div>
      )}
    </>
  );
}

/**
 * How a first email ends, and what kind of thing is sold. Both have an answer already (the kind of business
 * picked above sets the first; the second may stay unsaid), so a new account is not made to decide them.
 */
function OfferOptions({ s, folded }: { s: AppSettings; folded: boolean }) {
  const fields = (
    <div className="grid sm:grid-cols-2 gap-x-5 gap-y-5">
      {/* What every first email ends with: one small thing the seller can keep, answerable with a word. */}
      <div>
        <label htmlFor="firstStep" className="block text-sm font-medium text-ink mb-1.5">
          What should your first email offer?
        </label>
        <select id="firstStep" name="firstStep" className="select" defaultValue={sellerOf(s).firstStep}>
          {FIRST_STEP_KEYS.map((k) => (
            <option key={k} value={k}>
              {FIRST_STEPS[k].label}
            </option>
          ))}
        </select>
        <p className="text-xs text-ink-muted mt-1.5 leading-relaxed">Every first email ends with one easy question: may I send you this?</p>
      </div>
      {/* How an email speaks of it: someone who does a job, supplies a product, builds software or advises. */}
      <div>
        <label htmlFor="offerKind" className="block text-sm font-medium text-ink mb-1.5">
          What kind of thing is it?
        </label>
        <select id="offerKind" name="offerKind" className="select" defaultValue={s.offerKind}>
          <option value="">Not said</option>
          {OFFER_KINDS.map((k) => (
            <option key={k} value={k}>
              {OFFER_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <p className="text-xs text-ink-muted mt-1.5 leading-relaxed">A service, a product, software or advice: it changes how an email speaks of it.</p>
      </div>
    </div>
  );
  if (!folded) return fields;
  return (
    <details>
      <summary className="disclosure text-sm font-medium">How your first email ends (optional)</summary>
      <div className="mt-3">{fields}</div>
    </details>
  );
}

/** `firstRun`: the first-run setup, which asks only for what is needed and leaves the rest folded away. */
export function ProfileStepFields({ step, s, countries, firstRun = false }: { step: ProfileStep; s: AppSettings; countries: { code: string; name: string }[]; firstRun?: boolean }) {
  return (
    <>
    {step === "you" && firstRun && (
      <div className="px-6 py-5 space-y-5">
        <div className="grid sm:grid-cols-2 gap-x-5 gap-y-5">
          <FormField label="Your name" name="senderName" {...fieldLimits("senderName")} value={s.senderName} placeholder="First and last name" autoComplete="name" needed={!s.senderName} required />
          <FormField label="Company" name="senderCompany" {...fieldLimits("senderCompany")} value={s.senderCompany} placeholder="Your company" optional />
          <AddressFields initial={{ street: s.addressStreet, postalCode: s.addressPostalCode, city: s.addressCity, country: s.addressCountry, region: s.addressRegion }} countries={countries} onFile={s.addressStreet ? "" : s.postalAddress} />
        </div>
        <details open={Boolean(s.senderTitle || s.senderWebsite)}>
          <summary className="disclosure text-sm font-medium">Add your title and website (optional)</summary>
          <div className="grid sm:grid-cols-2 gap-x-5 gap-y-5 mt-3">
            <FormField label="Your title" name="senderTitle" {...fieldLimits("senderTitle")} value={s.senderTitle} placeholder="Founder" optional />
            <FormField label="Website" name="senderWebsite" {...fieldLimits("senderWebsite")} value={s.senderWebsite} placeholder="yourcompany.com" optional />
          </div>
        </details>
      </div>
    )}

    {step === "you" && !firstRun && (
      <>
        <div className="grid sm:grid-cols-2 gap-x-5 gap-y-5 px-6 py-5">
          <FormField label="Your name" name="senderName" {...fieldLimits("senderName")} value={s.senderName} placeholder="First and last name" autoComplete="name" needed={!s.senderName} required />
          <FormField label="Company" name="senderCompany" {...fieldLimits("senderCompany")} value={s.senderCompany} placeholder="Your company" optional />
          <AddressFields initial={{ street: s.addressStreet, postalCode: s.addressPostalCode, city: s.addressCity, country: s.addressCountry, region: s.addressRegion }} countries={countries} onFile={s.addressStreet ? "" : s.postalAddress} />
          <FormField label="Your title" name="senderTitle" {...fieldLimits("senderTitle")} value={s.senderTitle} placeholder="Founder" optional />
          <FormField label="Website" name="senderWebsite" {...fieldLimits("senderWebsite")} value={s.senderWebsite} placeholder="yourcompany.com" optional />
        </div>
        <div id="signature" className="mx-6 mb-6 rounded-xl border border-line bg-surface-2 px-4 py-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-ink-faint">How your emails end</div>
          <pre className="letter-text font-sans whitespace-pre-wrap text-ink mt-2">{signatureBlock(s)}</pre>
          {!signatureBlock(s).trim() && <p className="text-sm text-ink-muted mt-2">Fill in your name, and your signature appears here.</p>}
          <details className="mt-3" open={Boolean(s.signature)}>
            <summary className="disclosure text-xs text-ink-muted">Write my own signature</summary>
            {/* Editable: what is typed here is used as written. Left as it is, it follows the details above. */}
            <textarea id="signatureText" name="signature" maxLength={PROFILE_RULES.signature.max} aria-label="Your own signature" className="textarea letter-text font-sans mt-2.5" rows={4} defaultValue={signatureLines(s)} placeholder="Your name&#10;Your title, your company&#10;Your address" />
            {s.signature && (
              <button className="btn btn-sm btn-ghost mt-2" name="useDetails" value="1" title="Build the signature from your details again">
                Use my details
              </button>
            )}
          </details>
        </div>
      </>
    )}

    {step === "offer" && (
      <div className="space-y-5 px-6 py-5">
        {/* A head start for someone who has not described what they sell yet: one list to choose from, which
            writes a first draft into the two boxes below. */}
        {!saysEnough(s.offer) && <ProfessionPicker />}
        <div className="space-y-5">
          <FormField wide rows={3} label="What do you offer?" name="offer" {...fieldLimits("offer")} value={s.offer} needed={!saysEnough(s.offer)} required placeholder="I build custom software tools and automations that take repetitive work off people's hands." />
          <FormField wide rows={2} label="What does your customer get out of it?" name="offerResult" {...fieldLimits("offerResult")} value={s.offerResult} needed={!saysEnough(s.offerResult)} required placeholder="Fewer missed calls, and bookings that no longer need a phone call." />
        </div>
        {/* Two choices with sensible answers already in place. In the first-run setup they are folded away; in Settings they are in view. */}
        <OfferOptions s={s} folded={firstRun} />
        {/* More than one thing to sell: a name for this one, and the others. Not asked in the first-run setup. */}
        {!firstRun && (
          <>
            <FormField wide label="A short name for this offer" name="offerName" maxLength={OFFER_NAME_MAX} value={s.offerName} optional placeholder="Custom software" hint="Only you see it. It is how you pick this offer when you start a search." />
            <div className="pt-5 border-t border-line">
              <OffersEditor initial={s.offers} />
            </div>
          </>
        )}
      </div>
    )}

    {step === "audience" && (
      <div className="px-6 py-5 space-y-6">
        <AudienceEditor initial={{ kinds: s.targetKinds, places: s.targetPlaces, sizes: s.targetSizes, needsWebsite: s.targetNeedsWebsite, needsPhone: s.targetNeedsPhone, exclude: s.excludeKinds }} countries={countries} />
        {/* In the first-run setup this is a step of its own (FitFields). */}
        {!firstRun && <FitFields s={s} withExamples />}
      </div>
    )}
    {step === "extras" && (
      <div className="space-y-5 px-6 py-5">
        <FormField wide label="Booking link" name="bookingLink" {...fieldLimits("bookingLink")} value={s.bookingLink} optional placeholder="https://cal.com/you/intro" hint="Offered when someone asks for a call. It is the only link an email may contain." />
        <FormField wide rows={3} label="Results you can back up" name="proofPoints" {...fieldLimits("proofPoints")} value={s.proofPoints} optional placeholder="Built the booking system of a dental clinic: phone calls down by a third." hint="Only what is true. Nothing else is ever claimed about your past work." />
        <FormField wide rows={5} label="How you write" name="voiceSamples" {...fieldLimits("voiceSamples")} value={s.voiceSamples} optional hint="Paste two or three emails you wrote yourself. New emails follow your rhythm and choice of words; the content is not copied." />
      </div>
    )}
    </>
  );
}
