/**
 * What someone typed into a sign-in form, kept for the page that follows an error, so that only the password
 * is typed again. Kept in a short-lived cookie of this browser, never in the address of the page: an email
 * address in a URL ends up in the browser's history, in logs along the way and in whatever the page links to.
 * Web application only.
 */
import { cookies } from "next/headers";

const COOKIE = "radar_form";
const MINUTES = 10;
export interface FormMemory {
  email: string;
  first: string;
  last: string;
}
const EMPTY: FormMemory = { email: "", first: "", last: "" };
const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");

/** Called by an action before it sends the browser back to a form. */
export async function rememberForm(m: Partial<FormMemory>): Promise<void> {
  const value = JSON.stringify({ email: clip(m.email, 200), first: clip(m.first, 40), last: clip(m.last, 40) });
  (await cookies()).set(COOKIE, value, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.APP_ENV !== "test", path: "/", maxAge: MINUTES * 60 });
}

/** Read by the sign-in pages. Empty when nothing was typed in the last few minutes. */
export async function formMemory(): Promise<FormMemory> {
  try {
    const raw = (await cookies()).get(COOKIE)?.value;
    if (!raw) return EMPTY;
    const v = JSON.parse(raw) as Record<string, unknown>;
    return { email: clip(v.email, 200), first: clip(v.first, 40), last: clip(v.last, 40) };
  } catch {
    return EMPTY;
  }
}

/** Signing in or out ends it: nothing typed before is offered to whoever uses the browser next. */
export async function forgetForm(): Promise<void> {
  (await cookies()).delete(COOKIE);
}
