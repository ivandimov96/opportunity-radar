/**
 * Two workspaces on one PostgreSQL database, through the restricted application role and a pool of
 * connections that is reused between them. What SQLite could not prove: the database itself refuses to
 * show or change another workspace's rows, whatever the query says.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { withWorkspace } from "@/db/pg/client";
import { businesses, facts, suppressions, workspaces } from "@/db/pg/schema";
import { createTestDatabase, type TestDatabase } from "./helpers";

const A = "ws-harbour";
const B = "ws-meadow";
/** The database's own words for why a statement was refused (the driver's error sits under the query builder's). */
const refusal = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
  } catch (e) {
    const err = e as Error & { cause?: Error };
    return `${err.message} | ${err.cause?.message ?? ""}`;
  }
  return "(not refused)";
};
const biz = (id: string, name: string) => ({ id, name, nameNormalized: name.toLowerCase(), industry: "generic", firstProvider: "csv" });

describe("tenant isolation in PostgreSQL", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
    const createdAt = "2026-12-01T09:00:00.000Z";
    // Workspaces are made by the sign-in, with an account: the application's role cannot add one (see below).
    await t.owner.query("insert into workspaces (id, name, plan, created_at) values ($1, 'Harbour', 'trial', $3), ($2, 'Meadow', 'trial', $3)", [A, B, createdAt]);
    await withWorkspace(t.db, A, (tx) => tx.insert(businesses).values(biz("a-1", "Fernhill Joinery")));
    await withWorkspace(t.db, B, (tx) => tx.insert(businesses).values(biz("b-1", "Fernhill Joinery")));
  });
  afterAll(async () => t?.close());

  it("runs as a role that is neither owner nor superuser and cannot bypass row-level security", async () => {
    const r = await t.pool.query("select current_user, (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) as powerful, (select tableowner from pg_tables where tablename = 'businesses') as owner");
    expect(r.rows[0]).toMatchObject({ current_user: "radar_app_test", powerful: false });
    expect(r.rows[0].owner).not.toBe("radar_app_test");
    await expect(t.pool.query("create table sneaky (id int)")).rejects.toThrow(/permission denied/);
    await expect(t.pool.query("alter table businesses disable row level security")).rejects.toThrow(/must be owner/);
  });

  it("is migrated by an owner that is no superuser, cannot bypass row-level security, and sees no tenant row itself", async () => {
    const c = new pg.Client({ connectionString: `postgres://radar_owner@127.0.0.1:${process.env.RADAR_PG_PORT ?? "54329"}/${t.name}` });
    await c.connect();
    try {
      const who = await c.query("select rolsuper, rolbypassrls, rolcreatedb from pg_roles where rolname = current_user");
      expect(who.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false, rolcreatedb: false });
      expect((await c.query("select tableowner from pg_tables where tablename = 'businesses'")).rows[0].tableowner).toBe("radar_owner");
      // Row-level security is forced: owning the table shows the owner nothing, in any workspace or none.
      expect((await c.query("select count(*)::int as n from businesses")).rows[0].n).toBe(0);
      await c.query("begin; select set_config('app.workspace_id', 'ws-harbour', true)");
      expect((await c.query("select count(*)::int as n from businesses")).rows[0].n).toBe(0);
      await c.query("rollback");
      // The one thing it reads through a policy of its own: the jobs table, for radar_enqueue.
      expect((await c.query("select polroles::regrole[]::text as roles from pg_policy where polname = 'jobs_owner_reads'")).rows[0].roles).toBe("{radar_owner}");
    } finally {
      await c.end();
    }
  });

  it("keeps accounts and workspaces with the sign-in: the application sees its own workspace and cannot make, change or remove one", async () => {
    await t.owner.query("insert into users (id, email, name, role, workspace_id) values ('u-a', 'ann@harbour.example', 'Ann', 'owner', $1), ('u-b', 'ben@meadow.example', 'Ben', 'owner', $2)", [A, B]);
    // No workspace named: neither list shows a row.
    expect(await t.db.select().from(workspaces)).toEqual([]);
    expect((await t.pool.query("select id from users")).rows).toEqual([]);
    // As a workspace: its own row, its own people, nobody else's.
    expect((await withWorkspace(t.db, A, (tx) => tx.select().from(workspaces))).map((w) => w.id)).toEqual([A]);
    expect((await withWorkspace(t.db, A, (tx) => tx.execute(sql`select email from users`))).rows).toEqual([{ email: "ann@harbour.example" }]);
    // And it can change none of it, not even its own.
    expect(await refusal(withWorkspace(t.db, A, (tx) => tx.execute(sql`insert into workspaces (id, name, plan, created_at) values ('ws-sneaky', 'x', 'owner', now())`)))).toMatch(/permission denied/);
    expect(await refusal(withWorkspace(t.db, A, (tx) => tx.execute(sql`update users set role = 'owner', workspace_id = ${B} where id = 'u-a'`)))).toMatch(/permission denied/);
    expect(await refusal(withWorkspace(t.db, A, (tx) => tx.execute(sql`delete from workspaces where id = ${B}`)))).toMatch(/permission denied/);
    expect((await withWorkspace(t.db, A, (tx) => tx.execute(sql`update workspaces set plan = 'owner' where id = ${A} returning id`))).rows).toEqual([]);
    for (const table of ["auth_accounts", "auth_sessions", "auth_verifications"]) await expect(t.pool.query(`select 1 from ${table}`)).rejects.toThrow(/permission denied/);
  });

  it("gives the sign-in's own role the accounts and nothing of any workspace's data", async () => {
    const c = new pg.Client({ connectionString: `postgres://radar_auth_local@127.0.0.1:${process.env.RADAR_PG_PORT ?? "54329"}/${t.name}` });
    await c.connect();
    try {
      expect((await c.query("select rolsuper or rolbypassrls or rolcreaterole as powerful from pg_roles where rolname = current_user")).rows[0].powerful).toBe(false);
      expect((await c.query("select email from users order by email")).rows.map((r) => r.email)).toEqual(["ann@harbour.example", "ben@meadow.example"]);
      for (const table of ["businesses", "outreach_drafts", "mailboxes", "settings", "suppressions", "jobs", "inbound_emails"]) await expect(c.query(`select 1 from ${table}`)).rejects.toThrow(/permission denied/);
      await expect(c.query("delete from workspaces")).rejects.toThrow(/permission denied/);
      await expect(c.query("create table sneaky (id int)")).rejects.toThrow(/permission denied/);
    } finally {
      await c.end();
    }
  });

  it("has every table either closed to its workspace by a forced policy, or on the short list that belongs to no workspace", async () => {
    // Shared by design: what the map and place sources returned (no customer's data), the product's own counters (rate limits under hashed keys among them), and the worker's sign of life.
    const SHARED = ["geocode_cache", "place_cache", "provider_cache", "provider_usage", "rate_limits", "source_cells", "source_places", "worker_heartbeats"];
    // Identity: the sign-in's own tables, closed to the application's role altogether; workspaces and users show a workspace only its own.
    const IDENTITY = ["auth_accounts", "auth_sessions", "auth_verifications", "users", "workspaces"];
    const tables = await t.owner.query(`
      select c.relname as name, c.relrowsecurity and c.relforcerowsecurity as forced,
             exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped) as scoped,
             (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' order by 1`);
    const open = tables.rows.filter((r) => !r.forced).map((r) => r.name);
    expect(open).toEqual(SHARED);
    for (const r of tables.rows.filter((x) => x.forced)) expect([r.name, r.policies > 0]).toEqual([r.name, true]);
    // Nothing that carries a workspace is left open, and nothing is closed without saying whose it is.
    expect(tables.rows.filter((r) => r.scoped && !r.forced).map((r) => r.name)).toEqual([]);
    expect(tables.rows.filter((r) => r.forced && !r.scoped).map((r) => r.name)).toEqual(IDENTITY.filter((n) => n !== "users"));
  });

  it("holds every JSON column to its shape, whoever writes the row", async () => {
    const bad = (statement: ReturnType<typeof sql>) => refusal(withWorkspace(t.db, A, (tx) => tx.execute(statement)));
    expect(await bad(sql`update businesses set lead_reasons = '{"not": "a list"}'::jsonb where id = 'a-1'`)).toMatch(/businesses_lead_reasons_is_array/);
    expect(await bad(sql`update businesses set lead_reasons = 'null'::jsonb where id = 'a-1'`)).toMatch(/businesses_lead_reasons_is_array/);
    expect(await bad(sql`insert into jobs (id, type, payload) values ('j-bad', 'sync_mailbox', '[1, 2]'::jsonb)`)).toMatch(/jobs_payload_is_object/);
    expect((await withWorkspace(t.db, A, (tx) => tx.execute(sql`update businesses set lead_reasons = '["has a website"]'::jsonb where id = 'a-1' returning id`))).rows).toEqual([{ id: "a-1" }]);
  });

  it("gives a new row the workspace of its transaction, and shows each workspace only its own rows", async () => {
    const a = await withWorkspace(t.db, A, (tx) => tx.select().from(businesses));
    const b = await withWorkspace(t.db, B, (tx) => tx.select().from(businesses));
    expect(a.map((r) => [r.id, r.workspaceId])).toEqual([["a-1", A]]);
    expect(b.map((r) => [r.id, r.workspaceId])).toEqual([["b-1", B]]);
    // The same company in both: two rows, never merged, never visible together.
    expect(a[0].name).toBe(b[0].name);
  });

  it("fails closed without a workspace: nothing is read and nothing can be written", async () => {
    expect(await t.db.select().from(businesses)).toEqual([]);
    await expect(t.db.insert(businesses).values(biz("x-1", "Nobody's"))).rejects.toThrow();
    expect((await t.db.update(businesses).set({ name: "Changed" }).where(eq(businesses.id, "a-1")).returning()).length).toBe(0);
    expect((await t.db.delete(businesses).where(eq(businesses.id, "a-1")).returning()).length).toBe(0);
    await expect(withWorkspace(t.db, "'; drop table businesses; --", async () => 1)).rejects.toThrow(/not a workspace id/);
  });

  it("does not carry a workspace from one use of a pooled connection to the next", async () => {
    // One connection only, so every statement below reuses it.
    const one = await t.pool.connect();
    try {
      await one.query("begin");
      await one.query("select set_config('app.workspace_id', $1, true)", [A]);
      expect((await one.query("select id from businesses")).rows).toEqual([{ id: "a-1" }]);
      await one.query("commit");
      // The transaction is over: the same connection now has no workspace.
      expect((await one.query("select nullif(current_setting('app.workspace_id', true), '') as ws")).rows[0].ws).toBeNull();
      expect((await one.query("select id from businesses")).rows).toEqual([]);
    } finally {
      one.release();
    }
    // An interleaved pair on the shared pool: each sees its own.
    const [a, b] = await Promise.all([withWorkspace(t.db, A, (tx) => tx.select({ id: businesses.id }).from(businesses)), withWorkspace(t.db, B, (tx) => tx.select({ id: businesses.id }).from(businesses))]);
    expect([a, b]).toEqual([[{ id: "a-1" }], [{ id: "b-1" }]]);
  });

  it("refuses to read, change, remove or forge rows of another workspace", async () => {
    await withWorkspace(t.db, A, async (tx) => {
      expect(await tx.select().from(businesses).where(eq(businesses.id, "b-1"))).toEqual([]);
      expect((await tx.update(businesses).set({ name: "Taken" }).where(eq(businesses.id, "b-1")).returning()).length).toBe(0);
      expect((await tx.delete(businesses).where(eq(businesses.id, "b-1")).returning()).length).toBe(0);
      // A join cannot reach across either.
      expect((await tx.execute(sql`select count(*)::int as n from businesses x join businesses y on x.name = y.name and x.id <> y.id`)).rows[0]).toEqual({ n: 0 });
    });
    // Naming the other workspace in the row itself is refused by the policy's check.
    expect(await refusal(withWorkspace(t.db, A, (tx) => tx.insert(businesses).values({ ...biz("a-forged", "Forged"), workspaceId: B })))).toMatch(/row-level security/);
    // Moving a row of one's own into the other workspace, too.
    expect(await refusal(withWorkspace(t.db, A, (tx) => tx.update(businesses).set({ workspaceId: B }).where(eq(businesses.id, "a-1"))))).toMatch(/row-level security/);
    expect((await withWorkspace(t.db, B, (tx) => tx.select().from(businesses))).map((r) => r.name)).toEqual(["Fernhill Joinery"]);
  });

  it("keeps a child row in the workspace of its parent, even for the owner of the schema", async () => {
    const fact = { id: "f-1", businessId: "b-1", key: "summary", status: "verified", method: "ai" };
    // From workspace A, a fact about B's business: the business is not visible, and the reference is refused.
    await expect(withWorkspace(t.db, A, (tx) => tx.insert(facts).values(fact))).rejects.toThrow();
    // Even a privileged insert that names workspace A for B's business breaks the same-workspace reference.
    await expect(t.owner.query("insert into facts (id, workspace_id, business_id, key, status, method) values ('f-2', $1, 'b-1', 'summary', 'verified', 'ai')", [A])).rejects.toThrow(/same_workspace/);
    await withWorkspace(t.db, B, (tx) => tx.insert(facts).values(fact));
    expect((await withWorkspace(t.db, B, (tx) => tx.select().from(facts))).length).toBe(1);
    expect((await withWorkspace(t.db, A, (tx) => tx.select().from(facts))).length).toBe(0);
  });

  it("keeps a do-not-contact list per workspace (finding F1 of the old schema)", async () => {
    await withWorkspace(t.db, A, (tx) => tx.insert(suppressions).values({ id: "s-a", value: "stop@fernhill.example", reason: "unsubscribed" }));
    expect(await withWorkspace(t.db, B, (tx) => tx.select().from(suppressions))).toEqual([]);
    expect((await withWorkspace(t.db, A, (tx) => tx.select().from(suppressions))).map((s) => [s.value, s.workspaceId])).toEqual([["stop@fernhill.example", A]]);
  });

  it("stores instants as timestamptz and gives the application the ISO string it has always used", async () => {
    const at = "2026-12-22T10:15:30.123Z";
    await withWorkspace(t.db, A, (tx) => tx.update(businesses).set({ investigatedAt: at }).where(eq(businesses.id, "a-1")));
    const row = (await withWorkspace(t.db, A, (tx) => tx.select().from(businesses)))[0];
    expect(row.investigatedAt).toBe(at);
    expect(row.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    const type = await t.owner.query("select data_type from information_schema.columns where table_name = 'businesses' and column_name = 'investigated_at'");
    expect(type.rows[0].data_type).toBe("timestamp with time zone");
  });
});

describe("values as they are stored and read back", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => t?.close());

  it("reads a stored string back as that string, also when it looks like a number, a boolean or JSON", async () => {
    // The application's own driver settings (src/db/client.ts) are what is under test: import them.
    await import("@/db/client");
    const { settings } = await import("@/db/schema");
    const values = ["78701", "true", "null", "[1,2]", '{"a":1}', "plain text", ""];
    await withWorkspace(t.db, "ws-first", async (tx) => {
      for (const [i, value] of values.entries()) await tx.insert(settings).values({ key: `k${i}`, value, updatedAt: "2026-12-22T10:00:00.000Z" });
      await tx.insert(settings).values({ key: "obj", value: { list: ["78701"], n: 5, on: true }, updatedAt: "2026-12-22T10:00:00.000Z" });
    });
    const rows = await withWorkspace(t.db, "ws-first", (tx) => tx.select().from(settings));
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    for (const [i, value] of values.entries()) expect(byKey[`k${i}`]).toBe(value);
    expect(byKey.obj).toEqual({ list: ["78701"], n: 5, on: true });
  });
});

describe("every tenant table is closed, including the ones added later", () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => t?.close());

  it("has row-level security forced and a policy for the application on every table that carries a workspace", async () => {
    // A table gets its columns from the generated migration and its security from a hand-written one: this is
    // the check that the second was not forgotten.
    const tables = await t.owner.query(`
      select c.relname as name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname and 'radar_app' = any(p.roles)) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r'
         and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'workspace_id')
       order by 1`);
    // Accounts carry a workspace but are identity: they are read to find out which workspace a request acts for.
    const tenant = tables.rows.filter((r) => r.name !== "users");
    expect(tenant.length).toBeGreaterThanOrEqual(25);
    expect(tenant.filter((r) => !r.enabled || !r.forced || r.policies < 1).map((r) => r.name)).toEqual([]);
  });
});
