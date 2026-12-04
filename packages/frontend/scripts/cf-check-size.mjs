#!/usr/bin/env node
// Checks the bundled Cloudflare Worker size against Cloudflare Workers limits using
// `wrangler deploy --dry-run --outdir`, measuring both uncompressed and gzipped module sizes.
//
// Usage:
//   node scripts/cf-check-size.mjs [--env staging|production]
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const MIB = 1024 * 1024;
const PLATFORM_UNCOMPRESSED_LIMIT_MIB = 64;
const PLATFORM_GZIP_PAID_LIMIT_MIB = 10;
const PLATFORM_GZIP_FREE_LIMIT_MIB = 3;

const uncompressedBudgetMib = Number(process.env.WORKER_SIZE_BUDGET_MIB ?? 60);
const gzipBudgetMib = Number(process.env.WORKER_GZIP_BUDGET_MIB ?? 9.5);

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(packageDir, ".open-next", "size-check");

function parseArgs(argv) {
  let env;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--env") {
      env = argv[++i];
      if (!env) throw new Error("--env requires a value");
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { env };
}

function filesUnder(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full) : [full];
  });
}

function main() {
  const { env } = parseArgs(process.argv.slice(2));
  const wranglerArgs = ["deploy", "--dry-run", "--outdir", outDir];
  if (env) wranglerArgs.push("--env", env);

  rmSync(outDir, { recursive: true, force: true });
  try {
    execFileSync("pnpm", ["exec", "wrangler", ...wranglerArgs], {
      cwd: packageDir,
      stdio: "inherit",
    });

    const modules = filesUnder(outDir).filter(
      (file) => !file.endsWith(".map") && !file.endsWith("README.md"),
    );

    const measured = modules.map((file) => {
      const bytes = readFileSync(file);
      return {
        file: relative(outDir, file),
        bytes: statSync(file).size,
        gzipBytes: gzipSync(bytes).byteLength,
      };
    });

    const totalBytes = measured.reduce((sum, item) => sum + item.bytes, 0);
    const totalGzipBytes = measured.reduce((sum, item) => sum + item.gzipBytes, 0);
    const totalMib = totalBytes / MIB;
    const totalGzipMib = totalGzipBytes / MIB;

    const largest = [...measured].sort((a, b) => b.bytes - a.bytes).slice(0, 5);

    console.log(
      `\nWorker bundle${env ? ` (${env})` : ""}: ${totalMib.toFixed(2)} MiB uncompressed ` +
        `(budget ${uncompressedBudgetMib} MiB / paid limit ${PLATFORM_UNCOMPRESSED_LIMIT_MIB} MiB), ` +
        `${totalGzipMib.toFixed(2)} MiB gzipped ` +
        `(budget ${gzipBudgetMib} MiB / paid limit ${PLATFORM_GZIP_PAID_LIMIT_MIB} MiB, free limit ${PLATFORM_GZIP_FREE_LIMIT_MIB} MiB)`,
    );
    for (const item of largest) {
      console.log(
        `  ${(item.bytes / MIB).toFixed(2)} MiB raw (${(item.gzipBytes / MIB).toFixed(2)} MiB gzip)  ${item.file}`,
      );
    }

    if (totalMib > uncompressedBudgetMib || totalGzipMib > gzipBudgetMib) {
      console.error(
        `\nWorker bundle exceeds budget (${uncompressedBudgetMib} MiB uncompressed / ${gzipBudgetMib} MiB gzipped).`,
      );
      process.exit(1);
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

main();
