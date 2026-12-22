/**
 * The application's own rules for a new account, whoever creates it (a password sign-up, Google, Microsoft, a
 * script): which workspace it gets and whether it owns one or waits on the list.
 *
 * - The very first account owns the first workspace (the product's own).
 * - Everyone after it owns a new trial workspace of their own and starts with the first-run setup
 *   (decision D64); with SIGNUP_MODE=waitlist they wait as a member until the list is opened.
 * - An account made on purpose names its role: an owner made that way shares the first workspace.
 */
import { and, eq, sql } from "drizzle-orm";
import { firstRow, getDb } from "@/db/client";
import { authDb } from "./db";
import { runUnscoped, scopeStore } from "@/db/scope";
import { FIRST_WORKSPACE_ID, settings, users, workspaces } from "@/db/schema";
import { newId, nowIso } from "@/lib/ids";

export type Role = "owner" | "member";

/** Whether someone who signs up gets to work straight away, or waits until accounts are opened by hand. */
export const signupsOpen = () => process.env.SIGNUP_MODE?.trim().toLowerCase() !== "waitlist";
/** The role of an account someone creates for themselves. The very first account always owns the first workspace. */
export const roleForSignup = (first: boolean): Role => (first || signupsOpen() ? "owner" : "member");

export async function workspaceForNewUser(first: boolean, name: string): Promise<string> {
  const id = first ? FIRST_WORKSPACE_ID : newId();
  // The first workspace is the product's own (no plan limits); everyone after it starts on the trial.
  // Made by the sign-in's own role: the application's role cannot add a workspace.
  await runUnscoped(() => authDb().insert(workspaces).values({ id, name: name ? `${name}'s workspace` : "", plan: first ? "owner" : "trial", createdAt: nowIso() }).onConflictDoNothing());
  return id;
}

/** Marks a workspace as new: its owner is taken through the first-run setup before the app opens (see src/app/setup). */
export async function markOnboardingPending(workspaceId: string): Promise<void> {
  // Written as the new workspace itself: the database refuses a row for one workspace from inside another.
  await scopeStore.run({ workspaceId }, async () => {
    const db = await getDb();
    await db.insert(settings).values({ workspaceId, key: "state:onboarding", value: "pending", updatedAt: nowIso() }).onConflictDoNothing();
  });
}

/** Whether a workspace still has the first-run setup ahead of it. Asked as that workspace: no other may read it. */
export async function onboardingPending(workspaceId: string): Promise<boolean> {
  const row = await scopeStore.run({ workspaceId }, async () => {
    const db = await getDb();
    return db.select({ value: settings.value }).from(settings).where(and(eq(settings.workspaceId, workspaceId), eq(settings.key, "state:onboarding"))).then(firstRow);
  });
  return row?.value === "pending";
}

/** What a new account is given. `trusted`: its address needs no confirming (the first account, or one made on purpose). */
export async function assignNewAccount(input: { name: string; role?: Role }): Promise<{ workspaceId: string; role: Role; trusted: boolean }> {
  const first = await runUnscoped(async () => Number((await authDb().select({ n: sql<number>`count(*)` }).from(users).then(firstRow))?.n ?? 0) === 0);
  const role = input.role ?? roleForSignup(first);
  const workspaceId = await workspaceForNewUser(first || input.role === "owner", input.name.trim().slice(0, 80));
  return { workspaceId, role, trusted: first || Boolean(input.role) };
}
