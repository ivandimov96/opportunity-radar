/**
 * For command-line scripts only: says once, at the top, which workspace the script works on. The application
 * has no default workspace (src/lib/workspace.ts): a script that does not say acts for nobody and is refused.
 * Never imported by the web application or the worker.
 */
import { FIRST_WORKSPACE_ID } from "@/db/schema";
import { setRequestWorkspace } from "@/lib/workspace";

/** The workspace named in RADAR_WORKSPACE, or the product's own (the first one). */
export function actAsWorkspace(id: string = process.env.RADAR_WORKSPACE?.trim() || FIRST_WORKSPACE_ID): string {
  setRequestWorkspace(async () => id);
  return id;
}
