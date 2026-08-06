#!/usr/bin/env node
/**
 * Generates src/generated/scripts.ts from workspace-scripts/*.js.
 *
 * The files in workspace-scripts/ are authored as real JavaScript modules so
 * they get editor support and are unit-tested directly. They also need to exist
 * as *strings* inside the Worker bundle, so they can be written into the DO's
 * virtual filesystem when a workspace is first seeded.
 *
 * Emitting a plain TS module avoids bundler Text-rule configuration entirely.
 * test/generated.test.ts fails if this output goes stale.
 */

import { readFileSync, writeFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = join(root, "workspace-scripts");
const outFile = join(root, "src", "generated", "scripts.ts");

const files = readdirSync(sourceDir)
  .filter((name) => name.endsWith(".js"))
  .sort();

const entries = files.map((name) => {
  const source = readFileSync(join(sourceDir, name), "utf8");
  const key = name.replace(/\.js$/, "");
  return `  ${JSON.stringify(key)}: ${JSON.stringify(source)},`;
});

const output = `// GENERATED FILE — do not edit.
// Source: workspace-scripts/*.js
// Regenerate with: npm run build:seed

/** Scripts seeded into the coach's workspace under /scripts/. */
export const SEED_SCRIPTS: Record<string, string> = {
${entries.join("\n")}
};

export const SEED_SCRIPT_NAMES = ${JSON.stringify(files.map((n) => n.replace(/\.js$/, "")))} as const;
`;

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, output);
console.log(`wrote ${outFile} (${files.length} scripts, ${output.length} bytes)`);
