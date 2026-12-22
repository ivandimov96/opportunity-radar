/**
 * What must be unique is unique within a workspace, never across them: one customer's data can neither
 * block another's nor be noticed by it. (Before this, a "do not contact" entry one workspace had made was
 * silently not stored for the next workspace that added the same address.)
 */
import { beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { ownerDb, resetEnv, useTempDb } from "../helpers";
import { jobs, suppressions } from "@/db/schema";
import { addSuppression, isSuppressed, listSuppressions } from "@/lib/email/suppression";
import { enqueueJob } from "@/lib/jobs/queue";
import { runInWorkspace } from "@/lib/workspace";

const A = "ws-harbour";
const B = "ws-meadow";

describe("uniqueness stays inside a workspace", () => {
  beforeEach(async () => {
    resetEnv({});
    await useTempDb();
  });

  it("lets two workspaces each keep the same address on their own do-not-contact list", async () => {
    expect(await runInWorkspace(A, () => addSuppression("pat@fernhill.example", "unsubscribed"))).toMatchObject({ added: true });
    // The second workspace's entry is stored too, and each sees exactly its own.
    expect(await runInWorkspace(B, () => addSuppression("pat@fernhill.example", "manual"))).toMatchObject({ added: true });
    expect(await runInWorkspace(A, () => isSuppressed("pat@fernhill.example"))).toBe(true);
    expect(await runInWorkspace(B, () => isSuppressed("pat@fernhill.example"))).toBe(true);
    expect((await runInWorkspace(B, () => listSuppressions())).map((s) => s.reason)).toEqual(["manual"]);
    expect((await ownerDb().select().from(suppressions)).map((s) => s.workspaceId).sort()).toEqual([A, B]);
    // Within one workspace the address is still listed once.
    expect(await runInWorkspace(A, () => addSuppression("pat@fernhill.example", "manual"))).toMatchObject({ added: false });
    // Removing it in one leaves the other's in place.
    const mine = (await runInWorkspace(A, () => listSuppressions()))[0];
    await runInWorkspace(A, async () => (await import("@/lib/email/suppression")).removeSuppression(mine.id));
    expect(await runInWorkspace(A, () => isSuppressed("pat@fernhill.example"))).toBe(false);
    expect(await runInWorkspace(B, () => isSuppressed("pat@fernhill.example"))).toBe(true);
  });

  it("lets two workspaces queue a job under the same key, and one workspace only once", async () => {
    const a1 = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { idempotencyKey: "same-key" }));
    const b1 = await runInWorkspace(B, () => enqueueJob("sync_mailbox", {}, { idempotencyKey: "same-key" }));
    const a2 = await runInWorkspace(A, () => enqueueJob("sync_mailbox", {}, { idempotencyKey: "same-key" }));
    expect(b1.id).not.toBe(a1.id);
    expect(a2.id).toBe(a1.id);
    expect((await ownerDb().select().from(jobs)).map((j) => j.workspaceId).sort()).toEqual([A, B]);
  });

  it("has no unique index on a workspace's table that reaches across workspaces", async () => {
    // Every unique index on a table with a workspace_id either names the workspace or is the row's own id.
    const rows = await ownerDb().execute<{ table: string; index: string; columns: string[] }>(sql`
      select c.relname as "table", i.relname as "index", array_agg(a.attname::text order by k.ord) as "columns"
        from pg_index x
        join pg_class c on c.oid = x.indrelid
        join pg_class i on i.oid = x.indexrelid
        join pg_namespace n on n.oid = c.relnamespace
        join unnest(x.indkey) with ordinality as k(attnum, ord) on true
        join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
       where n.nspname = 'public' and x.indisunique
         and exists (select 1 from pg_attribute w where w.attrelid = c.oid and w.attname = 'workspace_id' and not w.attisdropped)
       group by c.relname, i.relname`);
    // An account is an identity, not a workspace's data: one address is one account in the whole product.
    const IDENTITY = ["users"];
    const across = rows.rows.filter((r) => !IDENTITY.includes(r.table) && !r.columns.includes("workspace_id") && !(r.columns.length === 1 && r.columns[0] === "id"));
    // Rows that hang from one parent row (a business, a search) are unique under that parent, which has a workspace
    // of its own and can only be referenced from the same workspace (the same-workspace foreign keys).
    const underParent = across.filter((r) => ["business_id", "search_id"].includes(r.columns[0]));
    expect(across.filter((r) => !underParent.includes(r)).map((r) => `${r.table}.${r.index}(${r.columns.join(",")})`)).toEqual([]);
  });
});
