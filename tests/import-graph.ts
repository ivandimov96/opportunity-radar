/**
 * Following imports through the application's own files, for the tests that keep the processes apart
 * (what the worker may load, what a browser bundle may contain, which shared files may use the web framework).
 */
import fs from "node:fs";
import path from "node:path";

export const ROOT = process.cwd();

function resolveOwn(from: string, spec: string): string | null {
  const base = spec.startsWith("@/") ? path.join(ROOT, "src", spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(from), spec) : null;
  if (!base) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Every module a file asks for, statically or with import(): type-only imports load nothing and are left out. */
export function importsOf(file: string): string[] {
  const text = fs.readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\s+(type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)) if (!m[1]) out.push(m[2]);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]);
  return out;
}

/** The directive a file opens with ("use client", "use server"), if any. */
export function directiveOf(file: string): string | null {
  return fs.readFileSync(file, "utf8").match(/^\s*["'](use client|use server)["']/)?.[1] ?? null;
}

/** Every .ts/.tsx file under a folder. */
export function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/**
 * Each forbidden module reachable from an entry file, with the chain of files that leads to it.
 * `stopAt` names files the walk does not enter (a server action called from the browser is a network call,
 * not code in the bundle).
 */
export function reachable(entry: string, forbidden: (spec: string, own: string | null) => boolean, stopAt: (file: string) => boolean = () => false): string[] {
  const seen = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const found: string[] = [];
  while (queue.length) {
    const file = queue.shift()!;
    for (const spec of importsOf(file)) {
      const own = resolveOwn(file, spec);
      if (forbidden(spec, own)) {
        const chain: string[] = [];
        for (let cur: string | null = file; cur; cur = seen.get(cur) ?? null) chain.unshift(path.relative(ROOT, cur));
        found.push(`${chain.join(" → ")} → ${spec}`);
        continue;
      }
      if (own && !seen.has(own) && !stopAt(own)) {
        seen.set(own, file);
        queue.push(own);
      }
    }
  }
  return found;
}
