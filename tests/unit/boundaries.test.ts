/**
 * The boundaries between the parts, kept by tests instead of by separate packages (decision D80):
 * - shared code (`src/lib`, `src/db`) uses the web framework only in the few files named here;
 * - nothing that is sent to the browser contains the database, a provider's SDK, the settings or a secret.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, directiveOf, importsOf, reachable, sourceFiles } from "../import-graph";

const rel = (f: string) => path.relative(ROOT, f);
const WEB_ONLY = /^(react|react-dom|next)(\/|$)/;

/** Shared files that belong to the web application alone: they read the request (cookies, redirects). */
const WEB_SIDE_OF_SHARED = ["src/lib/auth/index.ts", "src/lib/auth/reset.ts", "src/lib/auth/social.ts", "src/lib/auth/verify.ts", "src/lib/request-workspace.ts"];

/** What must never be in a browser bundle. */
const SERVER_PACKAGES = /^(node:|pg($|\/)|drizzle-orm\/node-postgres|graphile-worker|better-auth($|\/)|@anthropic-ai\/|openai($|\/)|nodemailer|imapflow|postal-mime|cheerio|server-only)/;
const SERVER_FILES = ["src/db/client.ts", "src/db/scope.ts", "src/lib/config.ts", "src/lib/secret-box.ts", "src/lib/runtime-env.ts", "src/lib/settings.ts", "src/lib/workspace.ts"];

describe("shared code", () => {
  it("uses the web framework only in the files that belong to the web application", () => {
    const using = [...sourceFiles(path.join(ROOT, "src", "lib")), ...sourceFiles(path.join(ROOT, "src", "db"))].filter((f) => importsOf(f).some((s) => WEB_ONLY.test(s))).map(rel).sort();
    expect(using).toEqual([...WEB_SIDE_OF_SHARED].sort());
  });
});

describe("what is sent to the browser", () => {
  const clientFiles = sourceFiles(path.join(ROOT, "src")).filter((f) => directiveOf(f) === "use client");
  const leaks = (entry: string) =>
    reachable(
      entry,
      (spec, own) => SERVER_PACKAGES.test(spec) || (own !== null && SERVER_FILES.includes(rel(own))),
      // Calling a server action from the browser is a request to the server: its code stays there.
      (file) => directiveOf(file) === "use server",
    );

  it("has client components to check", () => {
    expect(clientFiles.length).toBeGreaterThan(10);
  });

  it("holds no database, provider SDK, settings or secret", () => {
    expect(clientFiles.flatMap(leaks)).toEqual([]);
  });

  it("is checked by a scan that does find such a thing where there is one", () => {
    expect(leaks(path.join(ROOT, "src", "lib", "queries.ts")).length).toBeGreaterThan(0);
  });
});
