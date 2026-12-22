import { describe, expect, it } from "vitest";
import { appEnv, checkEnvironment } from "@/lib/app-env";

describe("which environment a process is", () => {
  it("follows how the app was started when nothing says otherwise", () => {
    expect(appEnv({ NODE_ENV: "development" })).toBe("development");
    expect(appEnv({ NODE_ENV: "production" })).toBe("production");
    expect(appEnv({})).toBe("development");
    expect(appEnv({ NODE_ENV: "production", VITEST: "true" })).toBe("test");
  });

  it("takes the host's word: only the production deployment is production", () => {
    expect(appEnv({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production" })).toBe("production");
    expect(appEnv({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "preview" })).toBe("development");
  });

  it("lets APP_ENV say it outright and refuses a name it does not know", () => {
    expect(appEnv({ NODE_ENV: "production", APP_ENV: "test" })).toBe("test");
    expect(appEnv({ NODE_ENV: "development", APP_ENV: " Production " })).toBe("production");
    expect(() => appEnv({ APP_ENV: "staging" })).toThrow(/development, production or test/);
  });
});

describe("settings that do not fit their environment", () => {
  const production = { NODE_ENV: "production", AUTH_SECRET: "a-long-secret-for-signing", MAILBOX_SECRET: "another-long-secret", APP_URL: "https://app.radar.example", DATABASE_URL: "postgres://radar_app:pw@db.radar.example/radar", ACCOUNT_SMTP_HOST: "smtp.radar.example", VERCEL: "1", VERCEL_ENV: "production" };

  it("stops development and tests from opening the hosted database", () => {
    expect(checkEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgres://radar_app:pw@db.radar.example/radar" }).blocking).toHaveLength(1);
    expect(checkEnvironment({ VITEST: "true", DATABASE_URL: "postgres://radar_app:pw@db.radar.example/radar" }).blocking).toHaveLength(1);
    expect(checkEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgres://radar_app:pw@dev-db.radar.example/radar", DEV_REMOTE_DATABASE: "allow" }).blocking).toEqual([]);
    // The local cluster, by address or by default, is what development and tests are for.
    expect(checkEnvironment({ NODE_ENV: "development", DATABASE_URL: "postgres://radar_app_local@127.0.0.1:54329/radar_dev" })).toEqual({ env: "development", blocking: [], warnings: [] });
    expect(checkEnvironment({ NODE_ENV: "development" })).toEqual({ env: "development", blocking: [], warnings: [] });
  });

  it("says in development that the product's own emails are real", () => {
    expect(checkEnvironment({ NODE_ENV: "development", ACCOUNT_EMAILS: "on" }).warnings.join(" ")).toMatch(/real email/);
  });

  it("refuses the test mailbox in production", () => {
    expect(checkEnvironment({ ...production, MAIL_PROVIDER: "fake" }).blocking.join(" ")).toMatch(/reach nobody/);
  });

  it("has nothing to say about a complete production", () => {
    expect(checkEnvironment(production)).toEqual({ env: "production", blocking: [], warnings: [] });
  });

  it("lists what production still lacks, one line each", () => {
    const bare = checkEnvironment({ NODE_ENV: "production", VERCEL: "1", VERCEL_ENV: "production" });
    expect(bare.blocking).toEqual([]);
    for (const word of ["AUTH_SECRET", "MAILBOX_SECRET", "APP_URL", "No database (DATABASE_URL)", "emails of its own"]) expect(bare.warnings.join("\n")).toContain(word);
    expect(checkEnvironment({ ...production, APP_URL: "http://app.radar.example" }).warnings.join(" ")).toMatch(/https/);
    expect(checkEnvironment({ ...production, APP_URL: "https://localhost:3000" }).warnings.join(" ")).toMatch(/this computer/);
    expect(checkEnvironment({ ...production, DATABASE_URL: "postgres://radar_app_local@127.0.0.1:54329/radar_dev" }).warnings.join(" ")).toMatch(/development database/);
    // The application must not hold the keys to the schema.
    expect(checkEnvironment({ ...production, DATABASE_URL: "postgres://neondb_owner:pw@db.radar.example/radar" }).warnings.join(" ")).toMatch(/restricted role/);
  });
});
