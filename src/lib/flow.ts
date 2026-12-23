/**
 * Which way of working the acting workspace is on (docs/REDESIGN.md).
 *
 * "classic": research and writing may run on their own, as Settings → Automation says.
 * "ideas":   the idea-first flow. Nothing paid starts without a confirmed, bounded scope
 *            (src/lib/ideas/runs.ts), research ends in ideas for the seller to choose from, and an
 *            email is written only for an idea the seller chose. The automatic paths of the classic
 *            flow (research, writing, searching and sending on its own) do not run for such a workspace,
 *            whatever its older settings say.
 *
 * The switch is a setting of the workspace (`flow`), read on the server every time: a page cannot
 * choose it, and a record written under one flow is never picked up by the other's automation.
 */
import { getSettings, type AppSettings } from "@/lib/settings";

export const isIdeas = (s: Pick<AppSettings, "flow">): boolean => s.flow === "ideas";

/** Is the acting workspace on the idea-first flow? */
export async function ideasFlow(): Promise<boolean> {
  return isIdeas(await getSettings());
}

/** Said when a paid step is asked for without a confirmed scope. An answer for the person, not a crash. */
export class ScopeRequiredError extends Error {
  constructor(message = "Nothing was started: research needs a confirmed scope first. Open Find, preview the cost and confirm how many businesses to research.") {
    super(message);
    this.name = "ScopeRequiredError";
  }
}
