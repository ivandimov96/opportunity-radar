/**
 * A sign-in through Google or Microsoft without Google or Microsoft: the test says what the provider would
 * have answered (its own id for the person, their address, their name), and Better Auth's own step that turns
 * such an answer into an account and a session does the rest. Nothing leaves the process.
 */
import { handleOAuthUserInfo } from "better-auth/oauth2";
import { getAuth } from "@/lib/auth/better";

export interface ProviderAnswer {
  /** The provider's own id for the person: what an account is tied to. */
  id: string;
  email: string;
  name?: string;
  /** Whether the provider vouches that the address is the person's (Google and Microsoft do for their own accounts). */
  emailVerified?: boolean;
}

/** The outcome as the callback route would see it: the account that is signed in, or why nobody is. */
export async function viaProvider(provider: "google" | "microsoft", who: ProviderAnswer): Promise<{ userId: string; isNew: boolean } | { error: string }> {
  const context = await getAuth().$context;
  const res = await handleOAuthUserInfo({ context } as never, {
    userInfo: { id: who.id, email: who.email.toLowerCase(), name: who.name ?? "", emailVerified: who.emailVerified ?? true, image: null },
    account: { providerId: provider, accountId: who.id, accessToken: "test-access-token" },
  });
  if (res.error || !res.data) return { error: String(res.error ?? "no account") };
  return { userId: res.data.user.id, isNew: Boolean(res.isRegister) };
}
