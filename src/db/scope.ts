/**
 * Whose data the running code may touch, as the database is told it.
 *
 * Every statement the application sends runs in a short transaction that names a workspace (and, for the
 * few paths that span workspaces on purpose, the system scope). Row-level security does the rest: with no
 * workspace named, tenant tables show nothing and refuse every write.
 *
 * This file knows nothing about users or requests. `src/lib/workspace.ts` decides which workspace a request
 * acts for and registers that decision here, so the database layer does not import the application.
 */
import { AsyncLocalStorage } from "node:async_hooks";

export interface Scope {
  workspaceId?: string;
  /** The product's own work across workspaces (see radar_system() in the migrations). Asked for by name, never by default. */
  system?: boolean;
  /** The workspace is being worked out right now: statements sent meanwhile (the sign-in lookups) carry none. */
  resolving?: boolean;
}

const g = globalThis as unknown as { __radarScope?: AsyncLocalStorage<Scope>; __radarScopeResolver?: () => Promise<string | null> };
// One store per process, also across dev-mode module reloads (the worker and the pages must share it).
export const scopeStore = (g.__radarScope ??= new AsyncLocalStorage<Scope>());

/** How the workspace is found when no code named one: the signed-in user's, as `src/lib/workspace.ts` decides. */
export function setWorkspaceResolver(fn: () => Promise<string | null>) {
  g.__radarScopeResolver = fn;
}

export async function currentScope(): Promise<{ workspaceId: string | null; system: boolean }> {
  const s = scopeStore.getStore();
  if (s?.workspaceId || s?.system) return { workspaceId: s.workspaceId ?? null, system: Boolean(s.system) };
  const resolve = g.__radarScopeResolver;
  if (s?.resolving || !resolve) return { workspaceId: null, system: false };
  return { workspaceId: await scopeStore.run({ resolving: true }, resolve), system: false };
}

/**
 * Runs `fn` with no workspace named: its statements reach only what belongs to no workspace (accounts,
 * sessions, shared reference data). Finding out who is signed in must run like this: it is the very lookup
 * the workspace of a request is worked out from, so it cannot wait for that answer itself.
 */
export function runUnscoped<T>(fn: () => Promise<T>): Promise<T> {
  return scopeStore.run({ resolving: true }, async () => await fn());
}

/** Runs `fn` across workspaces, for the product's own bookkeeping. Keeps the acting workspace, if any, for new rows. */
export function runAsSystem<T>(fn: () => Promise<T>): Promise<T> {
  // Awaited inside: a query builder is a lazy thenable, and one returned unawaited would only run after the scope is left.
  return scopeStore.run({ ...scopeStore.getStore(), resolving: false, system: true }, async () => await fn());
}
