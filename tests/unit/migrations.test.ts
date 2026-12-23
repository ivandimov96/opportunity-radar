/**
 * A table added by a migration says in that migration who may use it. Leaving it to a default goes wrong in
 * a database whose earlier migrations were run by another role: the application was then refused on every
 * table added later (found on 2026-12-22, when a mailbox could not be connected; fixed by 0019).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DIR = path.join(process.cwd(), "drizzle", "pg");
const files = fs.readdirSync(DIR).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

describe("migrations", () => {
  it("are all listed in the journal, in order", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(DIR, "meta", "_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
    expect(journal.entries.map((e) => `${e.tag}.sql`)).toEqual(files);
    const times = journal.entries.map((e) => e.when);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it("grant or withhold the application's rights on every table they add, by name", () => {
    // Up to 0018 the rights are said together in 0019; from there on, each migration says its own.
    const catchUp = fs.readFileSync(path.join(DIR, "0019_explicit_grants.sql"), "utf8");
    for (const table of ["rate_limits", "offer_versions", "evidence", "billing_events"]) expect(catchUp).toMatch(new RegExp(`GRANT [A-Z, ]+ ON "${table}" TO radar_app;`));
    const silent: string[] = [];
    for (const f of files.filter((x) => x > "0019")) {
      const sql = fs.readFileSync(path.join(DIR, f), "utf8");
      for (const [, table] of sql.matchAll(/CREATE TABLE "([a-z_]+)"/g)) if (!new RegExp(`(GRANT|REVOKE) [A-Z, ]+ ON [^;]*"${table}"`).test(sql)) silent.push(`${f}: ${table}`);
    }
    expect(silent).toEqual([]);
  });
});
