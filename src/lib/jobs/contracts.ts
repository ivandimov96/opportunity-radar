/**
 * What each kind of job is given: its contract, with a version (the migration brief, Phase 4: "typed,
 * versioned jobs ... IDs and versions in payloads, never credentials, full web pages or message bodies").
 *
 * A payload names what to work on by id and says how; everything else is read from the database when the
 * job runs, as the workspace it was queued in. It is checked twice: when it is queued (a mistake in the
 * code is caught where it is made) and when it runs (a row written by other code, or by a later version).
 *
 * Changing a contract: add the new shape under the next version number and keep reading the old one until
 * no job of it can still be queued. A worker that meets a version it does not know leaves the job for one
 * that does (two versions of the worker run side by side during a deploy).
 */
import { z } from "zod";
import type { JobType } from "./queue";

const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, "an id");

/** The current version of each contract. */
export const JOB_VERSION: Record<JobType, number> = { discover_search: 1, investigate_business: 2, generate_outreach: 2, send_email: 1, sync_mailbox: 1, process_reply: 1, check_draft: 1 };

const CONTRACTS = {
  discover_search: { 1: z.strictObject({ searchId: id }) },
  investigate_business: {
    1: z.strictObject({ businessId: id, mode: z.enum(["auto", "recrawl", "reanalyze"]).default("auto") }),
    // `runId`: the confirmed, bounded run this research belongs to (src/lib/ideas/runs.ts). A job of version 1 has none.
    2: z.strictObject({ businessId: id, mode: z.enum(["auto", "recrawl", "reanalyze"]).default("auto"), runId: id.nullable().default(null) }),
  },
  // `feedback`: a short instruction from the operator for a rewrite ("shorter", "mention the booking page"), never an email's text.
  generate_outreach: {
    1: z.strictObject({ businessId: id, step: z.number().int().min(0).max(9).default(0), feedback: z.string().max(500).nullable().default(null) }),
    // `opportunityId`: the idea the seller chose (the idea-first flow writes only for a chosen idea).
    2: z.strictObject({ businessId: id, step: z.number().int().min(0).max(9).default(0), feedback: z.string().max(500).nullable().default(null), opportunityId: id.nullable().default(null) }),
  },
  send_email: { 1: z.strictObject({ draftId: id }) },
  sync_mailbox: { 1: z.strictObject({}) },
  process_reply: { 1: z.strictObject({ inboundId: id }) },
  // Checks an edited email again. `digest` names the exact text that was frozen for the check: a result for
  // an older text never lands on a newer one.
  check_draft: { 1: z.strictObject({ draftId: id, digest: z.string().regex(/^[a-f0-9]{16,64}$/) }) },
} satisfies Record<JobType, Record<number, z.ZodType>>;

export type JobPayload<T extends JobType> = Record<string, unknown> & { v: number; _type?: T };

export class UnknownJobVersionError extends Error {}
export class InvalidJobPayloadError extends Error {}

/** Checks a payload against its contract when it is queued, and stamps the version. */
export function payloadFor<T extends JobType>(type: T, payload: Record<string, unknown>): Record<string, unknown> {
  const v = JOB_VERSION[type];
  const { v: _given, ...rest } = payload;
  const parsed = (CONTRACTS[type] as Record<number, z.ZodType>)[v].safeParse(rest);
  if (!parsed.success) throw new InvalidJobPayloadError(`A ${type} job cannot be queued with this payload: ${parsed.error.issues.map((i) => `${i.path.join(".") || "payload"} ${i.message}`).join("; ")}`);
  return { v, ...(parsed.data as Record<string, unknown>) };
}

/** Checks a stored payload when the job runs. A row without a version is of the first one. */
export function payloadOf<T extends JobType>(type: T, stored: Record<string, unknown> | null): JobPayload<T> {
  const { v: given, ...rest } = stored ?? {};
  const v = given === undefined ? 1 : Number(given);
  const contract = (CONTRACTS[type] as Record<number, z.ZodType>)[v];
  if (!contract) throw new UnknownJobVersionError(`This worker does not know version ${String(given)} of ${type} jobs (it knows up to ${JOB_VERSION[type]}).`);
  const parsed = contract.safeParse(rest);
  if (!parsed.success) throw new InvalidJobPayloadError(`The payload of this ${type} job does not fit its contract: ${parsed.error.issues.map((i) => `${i.path.join(".") || "payload"} ${i.message}`).join("; ")}`);
  return { v, ...(parsed.data as Record<string, unknown>) } as JobPayload<T>;
}
