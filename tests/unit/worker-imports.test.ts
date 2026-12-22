/**
 * The worker is a process of its own and loads nothing of the web framework: no React, no Next.js. This
 * follows every import from the worker's entry point through the application's own files and fails on the
 * first web-only module it reaches, naming the chain that leads there.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, reachable } from "../import-graph";

const WEB_ONLY = /^(react|react-dom|next)(\/|$)/;
const webOnlyReachableFrom = (entry: string) => reachable(entry, (spec) => WEB_ONLY.test(spec));

describe("the worker process", () => {
  it("loads nothing of the web framework", () => {
    expect(webOnlyReachableFrom(path.join(ROOT, "apps", "worker", "main.ts"))).toEqual([]);
  });

  it("is checked by a scan that does find such an import where there is one", () => {
    // The web application's own entry for finding a request's workspace uses the framework, by design.
    expect(webOnlyReachableFrom(path.join(ROOT, "src", "lib", "request-workspace.ts")).length).toBeGreaterThan(0);
  });
});
