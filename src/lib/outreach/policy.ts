/**
 * The rules about sending that are not the operator's to set in Settings: what the deployment allows at all,
 * what each kind of mailbox may be used for, and what is known about the rules of the recipient's country.
 * Kept in one file, with a version that is recorded with every decision, so that a change here can be read,
 * reviewed and traced. Nothing here claims that an email is lawful anywhere: it says what the product will
 * not do on its own, and what it leaves to a person.
 */
export const POLICY_VERSION = "send-policy-1";

type Env = Record<string, string | undefined>;
const on = (v: string | undefined) => ["on", "true", "1", "yes"].includes((v ?? "").trim().toLowerCase());
const off = (v: string | undefined) => ["off", "false", "0", "no"].includes((v ?? "").trim().toLowerCase());

/**
 * The deployment's own switches, above every workspace's settings.
 *   SENDING=off             nothing leaves, by hand or on its own (research and review go on).
 *   AUTOMATIC_SENDING=on    sending on its own is possible at all. Without it, it is off: a workspace's setting
 *                           alone never switches it on.
 */
export function deploymentSwitches(env: Env = process.env): { sending: boolean; automatic: boolean } {
  const sending = !off(env.SENDING);
  return { sending, automatic: sending && on(env.AUTOMATIC_SENDING) };
}

/** The kind of mailbox, as far as rules about its use go. */
export type MailboxClass = "gmail" | "microsoft" | "other" | "test";
export function mailboxClassOf(provider: string | null | undefined): MailboxClass {
  const p = (provider ?? "").toLowerCase();
  if (p === "fake") return "test";
  if (p === "gmail" || p === "google") return "gmail";
  if (["microsoft", "outlook", "office365", "hotmail"].includes(p)) return "microsoft";
  return "other";
}

/**
 * Whether the product may send on its own from a mailbox of this kind. A person sending their own approved
 * emails from their own mailbox is their use of it; the product deciding to send is another matter, and the
 * consumer and office mail services do not offer themselves for that. The list can be widened by the
 * operator of the deployment (AUTOMATIC_SENDING_MAILBOXES=other,microsoft), who then answers for it.
 */
export function automaticAllowedFrom(kind: MailboxClass, env: Env = process.env): boolean {
  if (kind === "test") return true;
  const allowed = (env.AUTOMATIC_SENDING_MAILBOXES ?? "other").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return allowed.includes(kind);
}

export interface CountryRule {
  /** Whether the product may send to a business there without a person looking at each email. */
  automatic: "allowed" | "review";
  /** What a person sending there should know, in one sentence. */
  note: string;
}
/**
 * What is recorded about writing to a business unasked, by the recipient's country. Two examples and a
 * default, not a survey of the world: where nothing is recorded, a person decides.
 */
const COUNTRY_RULES: Record<string, CountryRule> = {
  US: { automatic: "allowed", note: "Commercial email must identify the sender, carry a postal address and a working way to opt out." },
  GB: { automatic: "allowed", note: "Unasked business email is allowed to companies and LLPs; a sole trader or partnership must have agreed first." },
  CA: { automatic: "review", note: "Commercial email generally needs the recipient's consent, given or implied by a published address that does not refuse it." },
  DE: { automatic: "review", note: "Unasked advertising by email generally needs the recipient's prior consent, also between businesses." },
};
export const UNKNOWN_COUNTRY_RULE: CountryRule = { automatic: "review", note: "Nothing is recorded about the rules for writing to a business in this country: a person decides." };
export function countryRule(country: string | null | undefined): CountryRule {
  return COUNTRY_RULES[(country ?? "").trim().toUpperCase()] ?? UNKNOWN_COUNTRY_RULE;
}
