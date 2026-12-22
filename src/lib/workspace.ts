/**
 * Which workspace the running code is acting for. Searches, businesses and
 * everything derived from a business belong to one workspace, and every query
 * on them asks here whose data it may touch.
 *
 * The answer comes from, in this order:
 *  1. `runInWorkspace`: a job carries the workspace it was queued in, and the
 *     worker runs its handler inside it (there is no signed-in user there);
 *  2. the signed-in user of the current request (pages, actions, API routes).
 *
 * There is no third answer. Code that runs with neither (a script, a task of the
 * worker) names its workspace with `runInWorkspace`; code that does not is
 * refused: `workspaceId()` throws, and a statement sent anyway reaches the
 * database with no workspace, where it reads nothing and writes nothing.
 */
import { and, eq, inArray } from "drizzle-orm";
import { getDb, firstRow } from "@/db/client";
import { runAsSystem, scopeStore, setWorkspaceResolver } from "@/db/scope";
import { businesses, outreachDrafts, searches, workspaces } from "@/db/schema";

/** Runs `fn` (and everything it awaits) as the given workspace: the database is told the same (src/db/scope.ts). */
export function runInWorkspace<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  // Awaited inside: a query builder is a lazy thenable, and one returned unawaited would only run after the scope is left.
  return scopeStore.run({ workspaceId }, async () => await fn());
}
export { runAsSystem };

/**
 * The workspace of the request being answered, when the code runs in the web application: the signed-in
 * user's. The web application says how to find it (src/lib/request-workspace.ts); the worker, the scripts and
 * the tests that name their workspace never ask. Kept as a hook so that nothing of the web framework is loaded
 * by the worker.
 */
const g = globalThis as unknown as { __radarRequestWorkspace?: () => Promise<string | null> };
export function setRequestWorkspace(fn: () => Promise<string | null>) {
  g.__radarRequestWorkspace = fn;
}
const requestWorkspace = async (): Promise<string | null> => (g.__radarRequestWorkspace ? g.__radarRequestWorkspace() : null);

/** Thrown when code asks whose data it may touch and nobody said: not signed in, and no workspace named. */
export class NoWorkspaceError extends Error {
  constructor() {
    super("No workspace: nobody is signed in and the code named none (runInWorkspace).");
    this.name = "NoWorkspaceError";
  }
}

export async function workspaceId(): Promise<string> {
  const id = scopeStore.getStore()?.workspaceId ?? (await requestWorkspace());
  if (!id) throw new NoWorkspaceError();
  return id;
}
// Statements sent by code that named no workspace act for the signed-in user's. With nobody signed in they
// carry none, and the database shows them nothing.
setWorkspaceResolver(requestWorkspace);

/**
 * The id of every workspace, for the product's own round over them (the scheduler). The list is read in
 * the system scope: a workspace sees only its own row. What is then done for each is done as that workspace.
 */
export async function allWorkspaceIds(): Promise<string[]> {
  return runAsSystem(async () => {
    const db = await getDb();
    return (await db.select({ id: workspaces.id }).from(workspaces)).map((w) => w.id);
  });
}

/** Whether a business exists in the acting workspace. A business of another workspace is "not found". */
export async function businessInWorkspace(businessId: string): Promise<boolean> {
  if (!businessId) return false;
  const db = await getDb();
  return Boolean(await db.select({ id: businesses.id }).from(businesses).where(and(eq(businesses.id, businessId), eq(businesses.workspaceId, await workspaceId()))).then(firstRow));
}

/** For actions and jobs that take a business id and then write: refuses an id that is not in the acting workspace. */
export async function assertBusinessInWorkspace(businessId: string): Promise<void> {
  if (!(await businessInWorkspace(businessId))) throw new Error("That business no longer exists.");
}

export async function searchInWorkspace(searchId: string): Promise<boolean> {
  if (!searchId) return false;
  const db = await getDb();
  return Boolean(await db.select({ id: searches.id }).from(searches).where(and(eq(searches.id, searchId), eq(searches.workspaceId, await workspaceId()))).then(firstRow));
}

/**
 * Ids of the businesses of a workspace, as a subquery. Emails, replies, stages and activities have no
 * workspace of their own: they belong to the workspace of their business and are scoped with this.
 * Never awaited on its own (awaiting it would run it and hand back rows).
 */
export function businessIdsOf(db: Awaited<ReturnType<typeof getDb>>, ws: string) {
  return db.select({ id: businesses.id }).from(businesses).where(eq(businesses.workspaceId, ws));
}

/** An email by id, when it was written for a business of the acting workspace. Anyone else's email is "not found". */
export async function draftInWorkspace(draftId: string) {
  if (!draftId) return null;
  const db = await getDb();
  return (await db.select().from(outreachDrafts).where(and(eq(outreachDrafts.id, draftId), inArray(outreachDrafts.businessId, businessIdsOf(db, await workspaceId())))).then(firstRow)) ?? null;
}
