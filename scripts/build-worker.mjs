// Builds the worker into one file (dist/worker/main.mjs) that plain Node runs: `pnpm build:worker`, then
// `pnpm start:worker`. The application's own files are bundled, so the `@/` alias is resolved here and
// nothing needs TypeScript at run time; installed packages stay outside and are loaded from node_modules.
// The build fails if the worker reaches the web framework: React and Next.js are not its business.
import { build } from "esbuild";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const WEB_ONLY = /^(react|react-dom|next)(\/|$)/;

const result = await build({
  absWorkingDir: root,
  entryPoints: ["apps/worker/main.ts"],
  outfile: "dist/worker/main.mjs",
  bundle: true,
  platform: "node",
  target: "node24",
  format: "esm",
  packages: "external",
  alias: { "@": path.join(root, "src") },
  sourcemap: true,
  metafile: true,
  logLevel: "warning",
});

const web = Object.values(result.metafile.outputs).flatMap((o) => o.imports.map((i) => i.path)).filter((p) => WEB_ONLY.test(p));
if (web.length) {
  console.error(`The worker's build reaches the web framework: ${[...new Set(web)].join(", ")}`);
  process.exit(1);
}
const out = result.metafile.outputs["dist/worker/main.mjs"];
console.log(`Worker built: dist/worker/main.mjs (${Math.round(out.bytes / 1024)} kB, ${Object.keys(result.metafile.inputs).length} files of the application).`);
