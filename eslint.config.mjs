// Lint: the mistakes a type check does not catch. Kept to rules that point at real faults; style is not its
// business. (`pnpm lint`.) The Next.js rules and the two classic rules of hooks come from their own plugins:
// the `eslint-config-next` bundle pulls a dependency the registry did not have (docs/migration/STATUS.md).
import next from "@next/eslint-plugin-next";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { linterOptions: { reportUnusedDisableDirectives: "off" } },
  { ignores: [".next/**", "dist/**", "node_modules/**", "data/**", "drizzle/**", "test-results/**", "playwright-report/**", "next-env.d.ts", "public/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx,mts}"],
    rules: {
      // A name that starts with an underscore is unused on purpose (a parameter kept for its place).
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-empty-object-type": "off",
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    plugins: { "@next/next": next, "react-hooks": reactHooks },
    rules: {
      ...next.configs.recommended.rules,
      ...next.configs["core-web-vitals"].rules,
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      // The only images are small icons shipped with the application: the image optimiser adds nothing to them.
      "@next/next/no-img-element": "off",
    },
  },
);
