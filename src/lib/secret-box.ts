/**
 * Secrets a customer hands over (a mailbox app password, the long-lived token of a Microsoft sign-in) are
 * stored encrypted: AES-256-GCM (node:crypto), the key derived with HKDF from a secret of the deployment.
 * The database alone is not enough to read them, and a value that was changed in the database does not
 * decrypt. The clear text exists only in memory, on the server, at the moment a connection is opened.
 *
 * Keys have versions, so the secret can be changed without every customer connecting their mailbox again:
 *   MAILBOX_SECRET       the current secret: everything new is sealed with it;
 *   MAILBOX_SECRET_OLD   earlier secrets, comma-separated: only read with, never sealed with.
 * A sealed value names the key it was sealed with (a fingerprint of the key, not the secret), so the right
 * one is picked without trying. To change the secret: put the new one in MAILBOX_SECRET and the old one in
 * MAILBOX_SECRET_OLD; each stored value is sealed again with the new key the next time it is read
 * (src/lib/mail/index.ts); when none is left on the old key (System page), remove MAILBOX_SECRET_OLD.
 *
 * A value is bound to what it belongs to (`bind`: the workspace and the mailbox): copied to another row,
 * it does not open.
 *
 *   v2.<key id>.<iv>.<tag>.<ciphertext>   all base64url; `bind` is authenticated, not stored
 *   v1.<iv>.<tag>.<ciphertext>            the earlier form: no key id, not bound; still read, never written
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";

interface Key {
  id: string;
  bytes: Buffer;
}
const derive = (secret: string): Key => {
  const bytes = Buffer.from(hkdfSync("sha256", secret, "radar", "mailbox", 32));
  // Names the key without giving anything of it away that helps: a hash of the derived key under a fixed label.
  return { id: createHash("sha256").update("radar-key-id").update(bytes).digest("base64url").slice(0, 8), bytes };
};

function currentSecret(): string {
  const s = process.env.MAILBOX_SECRET || process.env.AUTH_SECRET;
  if (s && s.length >= 16) return s;
  if (process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test") throw new Error("MAILBOX_SECRET (or AUTH_SECRET) is not set: a mailbox password cannot be stored safely.");
  return "development-only-secret-not-for-production";
}
const currentKey = (): Key => derive(currentSecret());
/** The current key first, then the earlier ones. */
function keys(): Key[] {
  const old = (process.env.MAILBOX_SECRET_OLD ?? "").split(",").map((s) => s.trim()).filter((s) => s.length >= 16);
  return [currentKey(), ...old.map(derive)];
}

/** Seals with the current key. `bind` says what the value belongs to; it must be given again to open it. */
export function seal(plain: string, bind = ""): string {
  const key = currentKey();
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key.bytes, iv);
  c.setAAD(Buffer.from(bind, "utf8"));
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v2", key.id, iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

function decrypt(key: Key, iv: string, tag: string, body: string, bind: string | null): string | null {
  try {
    const d = createDecipheriv("aes-256-gcm", key.bytes, Buffer.from(iv, "base64url"));
    if (bind !== null) d.setAAD(Buffer.from(bind, "utf8"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** The clear text, or null when it cannot be read (no key for it is configured, it was altered, or it belongs elsewhere). */
export function open(sealed: string, bind = ""): string | null {
  const parts = sealed.split(".");
  if (parts[0] === "v2" && parts.length === 5) {
    const key = keys().find((k) => k.id === parts[1]);
    return key ? decrypt(key, parts[2], parts[3], parts[4], bind) : null;
  }
  if (parts[0] === "v1" && parts.length === 4) {
    for (const key of keys()) {
      const plain = decrypt(key, parts[1], parts[2], parts[3], null);
      if (plain !== null) return plain;
    }
  }
  return null;
}

/** Whether a stored value is in the current form and under the current key; one that is not is sealed again when next read. */
export function isCurrent(sealed: string): boolean {
  const parts = sealed.split(".");
  return parts[0] === "v2" && parts.length === 5 && parts[1] === currentKey().id;
}
