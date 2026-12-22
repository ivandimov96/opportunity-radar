/**
 * There is no default workspace. Code that runs with nobody signed in and names no workspace is refused:
 * asking "whose data?" throws, and a statement sent anyway reads nothing and writes nothing. (Until this,
 * such code quietly acted as the product's own workspace.)
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { testDefaults } from "../setup";
import { businesses, settings, suppressions } from "@/db/schema";
import { addSuppression } from "@/lib/email/suppression";
import { enqueueJob } from "@/lib/jobs/queue";
import { getSettings } from "@/lib/settings";
import { NoWorkspaceError, runInWorkspace, workspaceId } from "@/lib/workspace";
import { seedFixture } from "../fixtures/seed";

describe("code without a workspace", () => {
  let db: Awaited<ReturnType<typeof useTempDb>>;
  beforeEach(async () => {
    resetEnv({});
    db = await useTempDb();
    testDefaults.workspace = "ws-first";
    await seedFixture(); // the product's own workspace holds businesses and settings
    testDefaults.workspace = null; // from here on: nobody signed in, nothing named
  });
  afterEach(() => {
    testDefaults.workspace = "ws-first";
  });

  it("is told so when it asks whose data it may touch", async () => {
    await expect(workspaceId()).rejects.toBeInstanceOf(NoWorkspaceError);
    await expect(getSettings()).rejects.toBeInstanceOf(NoWorkspaceError);
    await expect(enqueueJob("sync_mailbox", {})).rejects.toBeInstanceOf(NoWorkspaceError);
  });

  it("reads nothing and writes nothing when it sends a statement anyway", async () => {
    expect((await ownerDb().select().from(businesses)).length).toBeGreaterThan(0);
    expect(await db.select().from(businesses)).toEqual([]);
    expect(await db.select().from(settings)).toEqual([]);
    expect((await db.update(businesses).set({ name: "Changed" }).returning()).length).toBe(0);
    expect((await db.delete(businesses).returning()).length).toBe(0);
    await expect(addSuppression("pat@fernhill.example", "manual")).rejects.toThrow();
    expect(await ownerDb().select().from(suppressions)).toEqual([]);
    expect((await ownerDb().select().from(businesses)).every((b) => b.name !== "Changed")).toBe(true);
  });

  it("works as soon as a workspace is named, and only in that one", async () => {
    expect((await runInWorkspace("ws-first", async () => db.select().from(businesses))).length).toBeGreaterThan(0);
    expect(await runInWorkspace("ws-harbour", async () => db.select().from(businesses))).toEqual([]);
    expect(await runInWorkspace("ws-harbour", () => workspaceId())).toBe("ws-harbour");
  });
});
