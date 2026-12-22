import { firstRow } from "@/db/client";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { resetEnv, useTempDb, ownerDb } from "../helpers";
import { FIRST_WORKSPACE_ID, authAccounts, businessSources, businesses, searches, users, workspaces } from "@/db/schema";
import { seedFixture } from "../fixtures/seed";
import { checkLogin, createUser, landingAfterSignIn } from "@/lib/auth";
import { viaProvider } from "../auth-helpers";
import { newId, nowIso } from "@/lib/ids";

describe("workspaces", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb([]);
  });

  it("exists from the start, and a row takes the workspace the code is acting for", async () => {
    expect((await ownerDb().select().from(workspaces)).map((w) => w.id)).toEqual([FIRST_WORKSPACE_ID]);
    const id = newId();
    // Through the application's own connection, acting as the first workspace (the tests' default, tests/setup.ts):
    // the row takes it. Outside any workspace a row is refused outright (see also no-workspace.test.ts).
    await db.insert(searches).values({ id, name: "s", industry: "generic", country: "GB", city: "Leeds", providers: ["google_maps"], createdAt: nowIso(), updatedAt: nowIso() } as typeof searches.$inferInsert);
    await expect(ownerDb().insert(searches).values({ id: newId(), name: "s", industry: "generic", country: "GB", city: "Leeds", providers: ["google_maps"], createdAt: nowIso(), updatedAt: nowIso() } as typeof searches.$inferInsert)).rejects.toThrow();
    expect((await ownerDb().select().from(searches).where(eq(searches.id, id)).then(firstRow))!.workspaceId).toBe(FIRST_WORKSPACE_ID);
    expect(businesses.workspaceId.name).toBe("workspace_id");
  });

  it("gives the first account the first workspace and every later account an empty one of its own", async () => {
    const owner = await createUser({ email: "owner@radar.example", password: "Password-1", name: "Olga Owner" });
    const second = await createUser({ email: "second@radar.example", password: "Password-2", name: "Sam Second" });
    const third = await createUser({ email: "third@radar.example", password: "Password-3" });
    if (!owner.ok || !second.ok || !third.ok) throw new Error("accounts were not created");
    expect(owner.user).toMatchObject({ role: "owner", workspaceId: FIRST_WORKSPACE_ID });
    // Someone who signs up owns their workspace and starts with the first-run setup; nothing of the first workspace is theirs.
    expect(second.user.role).toBe("owner");
    expect(await landingAfterSignIn(second.user)).toBe("/setup");
    expect((await ownerDb().select().from(workspaces).where(eq(workspaces.id, second.user.workspaceId)).then(firstRow))!.plan).toBe("trial");
    expect(second.user.workspaceId).not.toBe(FIRST_WORKSPACE_ID);
    expect(third.user.workspaceId).not.toBe(second.user.workspaceId);
    expect((await ownerDb().select().from(workspaces)).length).toBe(3);
    expect((await ownerDb().select().from(workspaces).where(eq(workspaces.id, second.user.workspaceId)).then(firstRow))!.name).toBe("Sam Second's workspace");
    // Signing in returns the same workspace that was given at sign-up.
    expect((await checkLogin("SECOND@radar.example", "Password-2"))!.workspaceId).toBe(second.user.workspaceId);
    expect((await ownerDb().select().from(users).where(eq(users.email, "second@radar.example")).then(firstRow))!.workspaceId).toBe(second.user.workspaceId);
  });

  it("keeps new accounts waiting when sign-ups are set to a waiting list", async () => {
    resetEnv({ SIGNUP_MODE: "waitlist" });
    const owner = await createUser({ email: "owner@radar.example", password: "Password-1" });
    const second = await createUser({ email: "second@radar.example", password: "Password-2" });
    if (!owner.ok || !second.ok) throw new Error("accounts were not created");
    expect(owner.user.role).toBe("owner");
    expect(second.user.role).toBe("member");
    expect(await landingAfterSignIn(second.user)).toBe("/welcome");
  });

  it("signs in with Microsoft: a new account of its own, the same one next time, and never an account made another way", async () => {
    await createUser({ email: "owner@radar.example", password: "Password-1" });
    const mira = { id: "ms-1", email: "Mira@Outlook.example", name: "Mira Microsoft" };
    const first = await viaProvider("microsoft", mira);
    if ("error" in first) throw new Error(first.error);
    expect(first.isNew).toBe(true);
    const created = (await ownerDb().select().from(users).where(eq(users.id, first.userId)).then(firstRow))!;
    expect(created).toMatchObject({ role: "owner", email: "mira@outlook.example", emailVerified: true });
    expect(created.workspaceId).not.toBe(FIRST_WORKSPACE_ID);
    expect(await landingAfterSignIn({ id: created.id, email: created.email, name: created.name, role: "owner", workspaceId: created.workspaceId, emailVerifiedAt: created.updatedAt })).toBe("/setup");
    // The same Microsoft identity next time: the same account, and no second one.
    expect(await viaProvider("microsoft", mira)).toEqual({ userId: first.userId, isNew: false });
    expect((await ownerDb().select().from(users)).length).toBe(2);
    // The account is tied to Microsoft's own id for the person, never to a password.
    expect(await ownerDb().select({ provider: authAccounts.providerId, account: authAccounts.accountId, password: authAccounts.password }).from(authAccounts).where(eq(authAccounts.userId, first.userId))).toEqual([{ provider: "microsoft", account: "ms-1", password: null }]);
    expect(await checkLogin("mira@outlook.example", "microsoft:ms-1")).toBeNull();
    // A different Microsoft identity reporting the same address is refused: an address is not an identity.
    expect(await viaProvider("microsoft", { ...mira, id: "ms-other" })).toEqual({ error: expect.stringMatching(/account not linked/i) });
    // An account made with a password is not opened by a Microsoft account that reports its address.
    expect(await viaProvider("microsoft", { id: "ms-2", email: "owner@radar.example", name: "" })).toEqual({ error: expect.stringMatching(/account not linked/i) });
    // Nor by a Google account that reports it.
    expect(await viaProvider("google", { id: "g-1", email: "mira@outlook.example", name: "Mira" })).toEqual({ error: expect.stringMatching(/account not linked/i) });
    expect((await ownerDb().select().from(users)).length).toBe(2);
    expect((await ownerDb().select().from(authAccounts)).length).toBe(2);
  });

  it("lets the same map listing be linked once in each workspace, and only once", async () => {
    const { businessIds } = await seedFixture();
    await ownerDb().insert(workspaces).values([{ id: "ws-a", name: "A", createdAt: nowIso() }, { id: "ws-b", name: "B", createdAt: nowIso() }]);
    // A business of its own in each workspace: a listing can only be linked to a business of the same workspace.
    const biz = async (workspaceId: string, id: string) => {
      await ownerDb().insert(businesses).values({ id, workspaceId, name: id, nameNormalized: id, industry: "generic", firstProvider: "google_maps" });
      return id;
    };
    const [a1, a2, b1] = [await biz("ws-a", "a-1"), await biz("ws-a", "a-2"), await biz("ws-b", "b-1")];
    const link = (workspaceId: string, businessId: string) => ownerDb().insert(businessSources).values({ id: newId(), workspaceId, businessId, provider: "google_maps", providerId: "place-shared-1" });
    await link("ws-a", a1);
    await link("ws-b", b1); // another workspace: allowed
    await expect(link("ws-a", a2)).rejects.toThrow(); // the same workspace again: refused by the database
    await expect(link("ws-a", businessIds[0])).rejects.toThrow(); // a business of another workspace: refused too
    expect((await ownerDb().select().from(businessSources).where(eq(businessSources.providerId, "place-shared-1"))).map((r) => r.workspaceId).sort()).toEqual(["ws-a", "ws-b"]);
  });
});
