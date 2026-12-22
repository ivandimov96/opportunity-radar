/**
 * The owner's own word that emails may go out without them: who gave it, when, for which mode, and until
 * when. Sending on its own needs this record, valid today, beside the workspace's setting and the
 * deployment's switch (src/lib/outreach/policy.ts): a setting left over from another time is not a go-ahead.
 * Giving it, renewing it and taking it back are written to the workspace's history.
 */
import { nowIso } from "@/lib/ids";
import { getState, setState } from "@/lib/settings";

export const AUTHORIZATION_DAYS = 90;
const KEY = "autopilot.authorization";
const LOG_KEY = "autopilot.authorizationLog";

export interface AutomaticAuthorization {
  by: string;
  at: string;
  expiresAt: string;
  mode: string;
  /** The most emails a day it covers: the daily limit as it stood when the word was given. */
  dailyLimit: number;
}
type LogEntry = { at: string; by: string; what: "given" | "revoked"; mode?: string };

async function log(entry: LogEntry) {
  const past = (await getState<LogEntry[]>(LOG_KEY)) ?? [];
  await setState(LOG_KEY, [...past.slice(-49), entry]);
}

/** Records the owner's go-ahead for sending on its own, good for ninety days. */
export async function authorizeAutomatic(by: string, mode: string, dailyLimit: number, now = new Date()): Promise<AutomaticAuthorization> {
  const record: AutomaticAuthorization = { by, at: now.toISOString(), expiresAt: new Date(now.getTime() + AUTHORIZATION_DAYS * 86_400_000).toISOString(), mode, dailyLimit };
  await setState(KEY, record);
  await log({ at: record.at, by, what: "given", mode });
  return record;
}

export async function revokeAutomatic(by: string): Promise<void> {
  if (!(await getState<AutomaticAuthorization | { revoked: true }>(KEY))) return;
  await setState(KEY, { revoked: true });
  await log({ at: nowIso(), by, what: "revoked" });
}

/** The go-ahead in force at this moment, or why there is none. */
export async function automaticAuthorization(now = new Date()): Promise<{ ok: true; record: AutomaticAuthorization } | { ok: false; reason: string }> {
  const r = await getState<AutomaticAuthorization | { revoked: true }>(KEY);
  if (!r || "revoked" in r) return { ok: false, reason: "You have not said that emails may go out on their own. Choose it again under Settings, Mailbox and sending." };
  if (new Date(r.expiresAt).getTime() <= now.getTime()) return { ok: false, reason: `Your go-ahead for sending on its own was given on ${r.at.slice(0, 10)} and has run out after ${AUTHORIZATION_DAYS} days. Choose it again under Settings to renew it.` };
  return { ok: true, record: r };
}

export async function authorizationLog(): Promise<LogEntry[]> {
  return (await getState<LogEntry[]>(LOG_KEY)) ?? [];
}
