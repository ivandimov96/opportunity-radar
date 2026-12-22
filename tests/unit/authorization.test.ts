/**
 * Every way into the server asks who is signed in before it does anything: each server action, each route.
 * Read from the source, so an action or a route added later without the check fails here.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, sourceFiles } from "../import-graph";

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
/** Each exported async function of a file, with the first statement of its body. */
function exportedActions(rel: string): { name: string; first: string }[] {
  const lines = read(rel).split("\n");
  // A signature is one line here (the formatter keeps it so); the first statement is the line after it.
  return lines.flatMap((line, i) => {
    const m = line.match(/^export async function (\w+)\(.*\{$/);
    return m ? [{ name: m[1], first: (lines[i + 1] ?? "").trim() }] : [];
  });
}

describe("who may call what", () => {
  it("starts every action of the workspace by asking for its owner", () => {
    const actions = exportedActions("src/app/actions.ts");
    expect(actions.length).toBeGreaterThan(40);
    const unguarded = actions.filter((a) => !/^(const \w+ = )?await requireOwner\(\);$/.test(a.first)).map((a) => `${a.name}: ${a.first}`);
    expect(unguarded).toEqual([]);
  });

  it("keeps the actions a visitor can use to a short, named list, and the others ask who is signed in", () => {
    const text = read("src/app/auth-actions.ts");
    const names = exportedActions("src/app/auth-actions.ts").map((a) => a.name).sort();
    // Signing in, up and out, and asking for or using a password link: nothing else works without an account.
    const VISITOR = ["loginAction", "logoutAction", "requestResetAction", "resetPasswordAction", "signupAction"];
    const SIGNED_IN = ["changePasswordAction", "resendVerificationAction"];
    expect(names).toEqual([...VISITOR, ...SIGNED_IN].sort());
    for (const name of SIGNED_IN) {
      const body = text.slice(text.indexOf(`export async function ${name}(`));
      expect(body.slice(0, body.indexOf("\n}"))).toMatch(/const user = await currentUser\(\);\n\s*if \(!user\) redirect\("\/login"\);/);
    }
  });

  it("has no other file of server actions", () => {
    const files = sourceFiles(path.join(ROOT, "src")).filter((f) => /^\s*["']use server["']/.test(fs.readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f)).sort();
    expect(files).toEqual(["src/app/actions.ts", "src/app/auth-actions.ts"]);
  });

  it("asks who is signed in in every route, except the ones that are the sign-in itself", () => {
    const routes = sourceFiles(path.join(ROOT, "src", "app")).filter((f) => path.basename(f) === "route.ts").map((f) => path.relative(ROOT, f)).sort();
    // The exchange with Google and Microsoft for signing in: there is nobody to ask for yet. Each only starts
    // or finishes that exchange, or says why it failed.
    const SIGN_IN = ["src/app/auth/failed/route.ts", "src/app/auth/google/callback/route.ts", "src/app/auth/google/route.ts", "src/app/auth/microsoft/callback/route.ts", "src/app/auth/microsoft/route.ts"];
    // Reached with a link out of an email, by someone who has no account: the link's own signed token is the proof.
    const BY_TOKEN = ["src/app/u/[token]/route.ts"];
    expect(read(BY_TOKEN[0])).toMatch(/readUnsubscribeToken\(token\)/);
    // Called by the payment provider: the signature over the bytes received is the proof, and the address does not exist while billing is off.
    const BY_SIGNATURE = ["src/app/api/billing/webhook/route.ts"];
    expect(read(BY_SIGNATURE[0])).toMatch(/if \(!billingEnabled\(\)\) return new Response\("Not found", \{ status: 404 \}\);[\s\S]*signatureValid\(raw,/);
    const asking = routes.filter((r) => /await currentUser\(\)/.test(read(r)));
    expect(routes.filter((r) => !asking.includes(r)).sort()).toEqual([...SIGN_IN, ...BY_TOKEN, ...BY_SIGNATURE].sort());
    // And each of those that asks refuses when the answer is nobody.
    for (const r of asking) expect([r, /if \(!user\)|if \(!\(await currentUser\(\)\)\)/.test(read(r))]).toEqual([r, true]);
  });
});
