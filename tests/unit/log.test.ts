/** The operational log carries events and reasons, never what they are about. */
import { describe, expect, it } from "vitest";
import { MAX_LOG_CHARS, logLine, redact } from "@/lib/log";
import { seal } from "@/lib/secret-box";

describe("what reaches the log", () => {
  it("takes out addresses, secrets, tokens, connection strings and what follows a question mark in a link", () => {
    const cases: [string, RegExp[]][] = [
      ["Not sent: pat@fernhill.example is on your do-not-contact list (unsubscribed).", [/pat|fernhill/]],
      ["connect ECONNREFUSED postgres://radar_app:s3cret-pw@db.internal.example:5432/radar", [/s3cret|db\.internal|radar_app/]],
      ["GET https://app.radar.example/reset-password?token=abc123def456 failed", [/abc123def456|token=/]],
      ["Authorization: Bearer sk-ant-api03-abcdefghijklmnop", [/sk-ant|abcdefghij/]],
      ['{"refresh_token":"0.AXoA-very-long-value","password":"hunter2hunter2"}', [/0\.AXoA|hunter2/]],
      [`stored secret ${seal("app password", "mailbox:ws:a@x.example")} could not be read`, [/v2\.[A-Za-z0-9_-]{8}\./]],
      ["session 8f3b2c1d9e7a4b6c8d0e1f2a3b4c5d6e7f8a9b0c was not found", [/8f3b2c1d9e7a/]],
    ];
    for (const [text, mustNotShow] of cases) for (const re of mustNotShow) expect([text, re.test(redact(text))]).toEqual([text, false]);
    // What a line is for stays readable.
    expect(redact("Not sent: pat@fernhill.example is on your do-not-contact list (unsubscribed).")).toBe("Not sent: [email] is on your do-not-contact list (unsubscribed).");
    expect(redact("GET https://app.radar.example/reset-password?token=abc123def456 failed")).toBe("GET https://app.radar.example/reset-password?[removed] failed");
  });

  it("does not let a page or a message through by its length", () => {
    const page = "Welcome to our workshop. ".repeat(200);
    const out = redact(`The answer could not be read: ${page}`);
    expect(out.length).toBeLessThan(MAX_LOG_CHARS + 40);
    expect(out).toMatch(/… \(\d+ characters\)$/);
  });

  it("prints only the fields a log line is allowed to carry", () => {
    const line = logLine("worker", "job ended", { job: "j-1", type: "send_email", workspace: "ws-a", attempt: 2, outcome: "failed", to: "pat@fernhill.example", subject: "Idea for Fernhill" } as never, new Error("550 mailbox pat@fernhill.example unavailable"));
    expect(line).toBe("[worker] job ended job=j-1 type=send_email workspace=ws-a attempt=2 outcome=failed: 550 mailbox [email] unavailable");
  });
});
