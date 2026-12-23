/**
 * Seeds the isolated demo database (radar_demo): one account, a seller with an offer, and the idea-first
 * flow switched on. No businesses: finding them is the first thing to try. Everything is fictional.
 */
import { closeDatabase } from "@/db/client";
import { createUser } from "@/lib/auth";
import { actAsWorkspace } from "@/lib/script-workspace";
import { saveSettings, setFlow, setState } from "@/lib/settings";
import { SELLER } from "./world";

if (!/\/radar_(demo|e2e)(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("The demo seed only writes to radar_demo.");
actAsWorkspace();
await createUser({ email: "demo@radar.example", password: "Demo-pass-1", name: "Nell Harbour", role: "owner" });
await saveSettings({ ...SELLER, targetKinds: [...SELLER.targetKinds], senderTitle: "Owner", senderWebsite: "https://harbourforms.example" });
await setFlow("ideas");
await setState("onboarding", "done");
console.log("Seeded the demo: sign in as demo@radar.example with the password Demo-pass-1.");
await closeDatabase();
