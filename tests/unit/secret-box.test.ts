/**
 * Stored mailbox secrets: versioned keys (the secret can be changed without anyone connecting a mailbox
 * again), bound to what they belong to, and still readable in the earlier form.
 */
import { createCipheriv, hkdfSync, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isCurrent, open, seal } from "@/lib/secret-box";

const FIRST = "the-first-secret-of-the-deployment";
const SECOND = "the-second-secret-after-a-change";

/** A value as the earlier code stored it: `v1`, no key id, not bound. */
function sealV1(plain: string, secret: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", Buffer.from(hkdfSync("sha256", secret, "radar", "mailbox", 32)), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

describe("the secret box", () => {
  const before = { ...process.env };
  beforeEach(() => {
    process.env.MAILBOX_SECRET = FIRST;
    delete process.env.MAILBOX_SECRET_OLD;
  });
  afterEach(() => {
    process.env = { ...before };
  });

  it("names the key it sealed with, and shows neither the text nor the secret", () => {
    const sealed = seal("app password 123", "mailbox:ws-a:a@x.example");
    const [version, keyId] = sealed.split(".");
    expect(version).toBe("v2");
    expect(keyId).toHaveLength(8);
    expect(sealed).not.toContain("app password");
    expect(sealed).not.toContain(FIRST);
    expect(seal("app password 123", "mailbox:ws-a:a@x.example")).not.toBe(sealed); // a fresh nonce every time
    expect(open(sealed, "mailbox:ws-a:a@x.example")).toBe("app password 123");
    expect(isCurrent(sealed)).toBe(true);
  });

  it("opens only for what it was sealed for, and not when a single character was changed", () => {
    const sealed = seal("refresh-token", "mailbox:ws-a:a@x.example");
    expect(open(sealed, "mailbox:ws-b:a@x.example")).toBeNull();
    expect(open(sealed, "mailbox:ws-a:b@x.example")).toBeNull();
    expect(open(sealed)).toBeNull();
    const parts = sealed.split(".");
    // The first character: all of its bits are part of the first byte (the last character of base64 can carry bits that are ignored).
    parts[4] = (parts[4].startsWith("A") ? "B" : "A") + parts[4].slice(1);
    expect(open(parts.join("."), "mailbox:ws-a:a@x.example")).toBeNull();
  });

  it("keeps reading under the earlier secret after the secret is changed, and seals everything new under the new one", () => {
    const old = seal("kept", "bind");
    process.env.MAILBOX_SECRET = SECOND;
    // Without the earlier secret the value is unreadable (and says so by returning nothing, never garbage).
    expect(open(old, "bind")).toBeNull();
    process.env.MAILBOX_SECRET_OLD = `some-other-earlier-secret, ${FIRST}`;
    expect(open(old, "bind")).toBe("kept");
    expect(isCurrent(old)).toBe(false);
    const again = seal(open(old, "bind")!, "bind");
    expect(isCurrent(again)).toBe(true);
    expect(again.split(".")[1]).not.toBe(old.split(".")[1]);
    // Once everything is sealed again the earlier secret can go.
    delete process.env.MAILBOX_SECRET_OLD;
    expect(open(again, "bind")).toBe("kept");
  });

  it("still reads a value stored in the earlier form, under the current or an earlier secret, and counts it as due for sealing again", () => {
    const v1 = sealV1("old style", FIRST);
    expect(open(v1, "whatever it belongs to")).toBe("old style");
    expect(isCurrent(v1)).toBe(false);
    process.env.MAILBOX_SECRET = SECOND;
    expect(open(v1)).toBeNull();
    process.env.MAILBOX_SECRET_OLD = FIRST;
    expect(open(v1)).toBe("old style");
  });

  it("gives nothing back for what it did not seal", () => {
    for (const junk of ["", "plain text", "v1.a.b.c", "v2.a.b.c.d", "v3.x.y.z.w.q"]) expect(open(junk)).toBeNull();
  });
});
