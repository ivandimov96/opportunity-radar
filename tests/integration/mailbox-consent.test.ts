/**
 * Giving the product access to a Microsoft mailbox is a consent of its own, asked for by name, and its answer
 * is accepted only in the browser and for the account that asked: the two routes, with Microsoft played by the test.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const who = { current: null as null | { id: string; role: string; workspaceId: string } };
vi.mock("@/lib/auth", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/auth")>()), currentUser: async () => who.current }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
const connected: { address: string; refreshToken: string }[] = [];
vi.mock("@/lib/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail")>()),
  connectMicrosoftMailbox: async (signedIn: { address: string; refreshToken: string }) => (connected.push(signedIn), { ok: true as const, address: signedIn.address }),
}));

import { GET as start } from "@/app/auth/microsoft/mailbox/route";
import { GET as finish } from "@/app/auth/microsoft/mailbox/callback/route";
import { MICROSOFT_STATE_COOKIE, challengeOf } from "@/lib/mail/microsoft";
import { resetEnv, useTempDb } from "../helpers";

const SITE = "https://app.radar.example";
const NELL = { id: "user-nell", role: "owner", workspaceId: "ws-harbour" };
const idToken = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const cookieValue = (res: Response) => decodeURIComponent(((res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(`${MICROSOFT_STATE_COOKIE}=`)) ?? "").split(";")[0].split("=").slice(1).join("="));
const back = (query: string, cookie: string | null) => finish(new NextRequest(`${SITE}/auth/microsoft/mailbox/callback?${query}`, { headers: cookie ? { cookie: `${MICROSOFT_STATE_COOKIE}=${encodeURIComponent(cookie)}` } : {} }));
const where = (res: Response) => decodeURIComponent(res.headers.get("location") ?? "");

describe("consent for a Microsoft mailbox", () => {
  let tokenRequests: URLSearchParams[];
  beforeEach(async () => {
    resetEnv({ APP_URL: SITE, MICROSOFT_CLIENT_ID: "app-id", MICROSOFT_CLIENT_SECRET: "app-secret" });
    await useTempDb();
    who.current = NELL;
    connected.length = 0;
    tokenRequests = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: URLSearchParams }) => {
      tokenRequests.push(init.body);
      return new Response(JSON.stringify({ access_token: "at-1", refresh_token: "rt-1", expires_in: 3600, id_token: idToken({ email: "nell@harbour.example" }) }), { status: 200 });
    }));
  });

  it("is asked for by name, only by a signed-in owner, with a one-time state and a proof key that stay in this browser", async () => {
    who.current = null;
    expect(where(await start(new NextRequest(`${SITE}/auth/microsoft/mailbox`)))).toBe(`${SITE}/login`);
    who.current = { ...NELL, role: "member" };
    expect(where(await start(new NextRequest(`${SITE}/auth/microsoft/mailbox`)))).toBe(`${SITE}/welcome`);

    who.current = NELL;
    const res = await start(new NextRequest(`${SITE}/auth/microsoft/mailbox`));
    const to = new URL(res.headers.get("location")!);
    expect(to.origin).toBe("https://login.microsoftonline.com");
    // Mail access is named in the request (reading and sending), and it goes back to this site's own address only.
    expect(to.searchParams.get("scope")).toMatch(/IMAP\.AccessAsUser\.All.*SMTP\.Send/);
    expect(to.searchParams.get("redirect_uri")).toBe(`${SITE}/auth/microsoft/mailbox/callback`);
    const [state, userId, from, verifier] = cookieValue(res).split(".");
    expect([to.searchParams.get("state"), userId, from]).toEqual([state, NELL.id, "settings"]);
    expect(to.searchParams.get("code_challenge")).toBe(challengeOf(verifier));
    expect(to.toString()).not.toContain(verifier);
    const set = (res.headers.getSetCookie?.() ?? []).find((c) => c.startsWith(MICROSOFT_STATE_COOKIE))!;
    expect(set).toMatch(/HttpOnly/i);
    expect(set).toMatch(/Path=\/auth\/microsoft/i);
  });

  it("adds the mailbox when the answer is the one that was asked for, and proves it with the key only this browser holds", async () => {
    const cookie = cookieValue(await start(new NextRequest(`${SITE}/auth/microsoft/mailbox`)));
    const [state, , , verifier] = cookie.split(".");
    const res = await back(`code=the-code&state=${state}`, cookie);
    expect(where(res)).toContain("Connected nell@harbour.example with Microsoft");
    expect(connected).toEqual([expect.objectContaining({ address: "nell@harbour.example", refreshToken: "rt-1" })]);
    expect(Object.fromEntries(tokenRequests[0])).toMatchObject({ grant_type: "authorization_code", code: "the-code", code_verifier: verifier, redirect_uri: `${SITE}/auth/microsoft/mailbox/callback` });
    // Nothing of the tokens is in the address the browser is sent to.
    expect(where(res)).not.toMatch(/rt-1|at-1/);
  });

  it("adds nothing when the person cancels, when the answer does not match the question, or when it arrives for another account", async () => {
    const cookie = cookieValue(await start(new NextRequest(`${SITE}/auth/microsoft/mailbox`)));
    const [state] = cookie.split(".");
    expect(where(await back("error=access_denied", cookie))).toContain("was canceled, so no mailbox was added");
    // A code with a state that was never issued here (a forged link someone was made to open).
    expect(where(await back("code=the-code&state=someone-elses", cookie))).toContain("was interrupted");
    // The right state, but no cookie: another browser.
    expect(where(await back(`code=the-code&state=${state}`, null))).toContain("was interrupted");
    // The right state and cookie, but someone else is signed in by now.
    who.current = { id: "user-other", role: "owner", workspaceId: "ws-meadow" };
    expect(where(await back(`code=the-code&state=${state}`, cookie))).toContain("was interrupted");
    // Nobody signed in at all.
    who.current = null;
    expect(where(await back(`code=the-code&state=${state}`, cookie))).toBe(`${SITE}/login`);
    expect(connected).toEqual([]);
    expect(tokenRequests).toEqual([]);
  });
});
