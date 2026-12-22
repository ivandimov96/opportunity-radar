import { describe, expect, it } from "vitest";
import { assertRuntimeEnv, runtimeEnvProblems } from "@/lib/runtime-env";

const prod = { NODE_ENV: "production", APP_ENV: "production" };
const web = { ...prod, DATABASE_URL: "postgres://radar_app:pw@db.radar.example/radar?sslmode=verify-full", AUTH_SECRET: "a-long-secret-for-signing", MAILBOX_SECRET: "another-long-secret-here", APP_URL: "https://app.radar.example", AUTH_DATABASE_URL: "postgres://radar_auth:pw@db.radar.example/radar?sslmode=verify-full" };
const worker = { ...prod, DATABASE_URL: web.DATABASE_URL, WORKER_DATABASE_URL: "postgres://radar_worker:pw@db.radar.example/radar?sslmode=verify-full", AUTH_SECRET: web.AUTH_SECRET, MAILBOX_SECRET: web.MAILBOX_SECRET };

describe("the settings each process needs", () => {
  it("asks nothing of development and tests, which run on the local cluster", () => {
    expect(runtimeEnvProblems("web", { NODE_ENV: "development" })).toEqual([]);
    expect(runtimeEnvProblems("worker", { NODE_ENV: "development" })).toEqual([]);
    expect(runtimeEnvProblems("worker", { VITEST: "true", DATABASE_URL: "" })).toEqual([]);
  });

  it("still refuses a value that could not work, wherever it is given", () => {
    expect(runtimeEnvProblems("web", { NODE_ENV: "development", DATABASE_URL: "sqlite://./dev.db" })).toEqual(["DATABASE_URL must be a PostgreSQL address (postgres://...)."]);
    expect(runtimeEnvProblems("worker", { NODE_ENV: "development", WORKER_CONCURRENCY: "0" })).toEqual(["WORKER_CONCURRENCY must be 1 or more."]);
    expect(runtimeEnvProblems("web", { NODE_ENV: "development", AUTH_SECRET: "short" })).toEqual(["AUTH_SECRET must be at least 16 characters."]);
  });

  it("needs everything of its own in production, and names what is missing without ever showing a value", () => {
    expect(runtimeEnvProblems("web", web)).toEqual([]);
    expect(runtimeEnvProblems("worker", worker)).toEqual([]);
    expect(runtimeEnvProblems("web", prod).sort()).toEqual(["APP_URL is not set.", "AUTH_DATABASE_URL is not set.", "AUTH_SECRET is not set.", "DATABASE_URL is not set.", "MAILBOX_SECRET is not set."]);
    expect(runtimeEnvProblems("worker", prod).sort()).toEqual(["AUTH_SECRET is not set.", "DATABASE_URL is not set.", "MAILBOX_SECRET is not set.", "WORKER_DATABASE_URL is not set."]);
    const said = runtimeEnvProblems("web", { ...web, APP_URL: "http://app.radar.example", AUTH_SECRET: "short" }).join(" ");
    expect(said).toMatch(/APP_URL must start with https/);
    expect(said).not.toContain("short");
    expect(said).not.toContain("app.radar.example");
    expect(runtimeEnvProblems("web", { ...web, APP_URL: "https://localhost:3000" })).toEqual(["APP_URL must not point at this computer."]);
  });

  it("keeps the owner's address out of a running process, and gives the queue a role of its own", () => {
    expect(runtimeEnvProblems("web", { ...web, DATABASE_OWNER_URL: "postgres://owner:pw@db.radar.example/radar?sslmode=verify-full" }).join(" ")).toMatch(/owner's address belongs to the migration step only/);
    expect(runtimeEnvProblems("worker", { ...worker, WORKER_DATABASE_URL: worker.DATABASE_URL }).join(" ")).toMatch(/role of its own/);
    // Sign-in has a role of its own too, and its address is the web application's alone.
    expect(runtimeEnvProblems("web", { ...web, AUTH_DATABASE_URL: web.DATABASE_URL }).join(" ")).toMatch(/sign-in has a role of its own/);
    expect(runtimeEnvProblems("worker", { ...worker, AUTH_DATABASE_URL: web.AUTH_DATABASE_URL }).join(" ")).toMatch(/belongs to the web application only/);
    // The web application does not need the worker's address, and is not asked for it.
    expect(runtimeEnvProblems("web", web).join(" ")).not.toMatch(/WORKER/);
  });

  it("reaches a hosted database over a checked, encrypted connection, and the queue over a direct one", () => {
    const plain = "postgres://radar_app:pw@db.radar.example/radar";
    expect(runtimeEnvProblems("web", { ...web, DATABASE_URL: plain })).toEqual(["DATABASE_URL must ask for an encrypted connection: end it with ?sslmode=verify-full."]);
    expect(runtimeEnvProblems("web", { ...web, AUTH_DATABASE_URL: "postgres://radar_auth:pw@db.radar.example/radar?sslmode=disable" }).join(" ")).toMatch(/AUTH_DATABASE_URL must ask for an encrypted connection/);
    expect(runtimeEnvProblems("web", { ...web, DATABASE_URL: `${plain}?sslmode=require&uselibpqcompat=true` }).join(" ")).toMatch(/without checking the server's certificate/);
    expect(runtimeEnvProblems("web", { ...web, DATABASE_URL: `${plain}?sslmode=require` })).toEqual([]);
    // The web application may use a pooled address; the worker may not.
    expect(runtimeEnvProblems("web", { ...web, DATABASE_URL: "postgres://radar_app:pw@ep-x-pooler.radar.example/radar?sslmode=verify-full" })).toEqual([]);
    expect(runtimeEnvProblems("worker", { ...worker, WORKER_DATABASE_URL: "postgres://radar_worker:pw@ep-x-pooler.radar.example/radar?sslmode=verify-full" }).join(" ")).toMatch(/needs the direct address/);
    // Nothing of this is asked of the local cluster in development.
    expect(runtimeEnvProblems("worker", { NODE_ENV: "development", WORKER_DATABASE_URL: "postgres://radar_worker_local@127.0.0.1:54329/radar_dev" })).toEqual([]);
  });

  it("stops a process that cannot run, and lets one that can", () => {
    expect(() => assertRuntimeEnv("worker", worker)).not.toThrow();
    expect(() => assertRuntimeEnv("worker", prod)).toThrow(/The worker cannot start with these settings:\n- /);
  });
});
