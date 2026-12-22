export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // The web application's way of finding a request's workspace (the signed-in user's).
  await import("@/lib/request-workspace");
  const { getConfig } = await import("@/lib/config");
  const cfg = getConfig();
  console.log(`[env] ${cfg.appEnv}${cfg.envWarnings.length ? `, ${cfg.envWarnings.length} thing(s) to look at (System page)` : ""}`);
  for (const w of cfg.envWarnings) console.warn(`[env] ${w}`);
  // What the web application itself needs, by name (the worker checks its own when it starts).
  const { runtimeEnvProblems } = await import("@/lib/runtime-env");
  for (const p of runtimeEnvProblems("web")) console.error(`[env] ${p}`);
  // Background work is the worker process's (apps/worker/main.ts): nothing of it starts here.
}
