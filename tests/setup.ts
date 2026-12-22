/** Per test file: no database of a test outlives its file, and no test inherits a real database address. */
import { afterAll } from "vitest";

// As in the web application: code that names no workspace acts for the signed-in user, when a test has one.
// Loaded at first use, not here: a test file that stands in for the framework's cookies must get to say so
// before anything that reads them is loaded.
// A test that signs nobody in acts as the product's own workspace, the way a script names the workspace it
// works on: the application itself has no such default (tests/integration/no-workspace.test.ts proves it).
export const testDefaults = { workspace: "ws-first" as string | null };
// Whatever the application registers as "the workspace of this request" (src/lib/request-workspace.ts does,
// whenever it is loaded) is kept, and the test's default is applied after it. Loaded at first use, not here.
let registered: (() => Promise<string | null>) | null = null;
const withDefault = async (): Promise<string | null> => {
  if (!registered) await import("@/lib/request-workspace");
  return (registered ? await registered() : null) ?? testDefaults.workspace;
};
Object.defineProperty(globalThis, "__radarRequestWorkspace", { configurable: true, get: () => withDefault, set: (fn: () => Promise<string | null>) => void (registered = fn) });
import { dropTempDb } from "./helpers";

delete process.env.DATABASE_URL;
delete process.env.DATABASE_OWNER_URL;
afterAll(() => dropTempDb());
