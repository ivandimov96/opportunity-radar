import { afterEach, describe, expect, it } from "vitest";
import { getConfig } from "@/lib/config";
import { resetEnv } from "../helpers";

describe("a deployment without a database of its own", () => {
  afterEach(() => resetEnv());

  it("sends nothing: on a serverless host, mail is on only with the address of a PostgreSQL database", () => {
    resetEnv({ VERCEL: "1", APP_ENV: "production", DATABASE_URL: undefined, MAIL_PROVIDER: "gmail", MAIL_USER: "sender@radar.example", MAIL_PASSWORD: "app-password" });
    expect(getConfig().ephemeral).toBe(true);
    expect(getConfig().mail).toMatchObject({ enabled: false, reason: expect.stringContaining("without a database of its own") });
    resetEnv({ VERCEL: "1", APP_ENV: "production", DATABASE_URL: "postgres://radar_app@db.radar.example/radar", MAIL_PROVIDER: "gmail", MAIL_USER: "sender@radar.example", MAIL_PASSWORD: "app-password" });
    expect(getConfig().ephemeral).toBe(false);
    expect(getConfig().mail.enabled).toBe(true);
  });
});
