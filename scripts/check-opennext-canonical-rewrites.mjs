#!/usr/bin/env node
// Verifies the built @opennextjs/cloudflare output before deploying:
//   1. At least one `routes-manifest.json` exists under `<open-next-dir>/server-functions`.
//   2. `rewrites.beforeFiles` preserves the four canonical-namespace proxy rewrites
//      (`/schemas/`, `/meta/`, `/registries/`, `/ns/`) pointing to `NEXT_PUBLIC_API_URL`'s origin.
//   3. No `redirects` rule hijacks any of those four canonical prefixes.
//   4. `<open-next-dir>/cloudflare/next-env.mjs` (if present) carries no baked `.env` values.
//
// Usage: node scripts/check-opennext-canonical-rewrites.mjs [open-next-dir]
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CANONICAL_PREFIXES = ["schemas", "meta", "registries", "ns"];

function findFilesByName(rootDir, targetName) {
  if (!existsSync(rootDir)) return [];
  const found = [];
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const full = join(rootDir, entry.name);
    if (entry.isDirectory()) found.push(...findFilesByName(full, targetName));
    else if (entry.name === targetName) found.push(full);
  }
  return found.sort();
}

function matchesRoute(rule, testPath) {
  if (typeof rule.regex === "string" && rule.regex.length > 0) {
    try {
      return new RegExp(rule.regex).test(testPath);
    } catch {
      return false;
    }
  }
  if (typeof rule.source === "string") {
    const prefixMatch = /^\/([a-z0-9_-]+)\/:path\*$/i.exec(rule.source);
    if (prefixMatch) {
      const p = prefixMatch[1];
      return testPath === `/${p}` || testPath.startsWith(`/${p}/`);
    }
    return rule.source === testPath;
  }
  return false;
}

export function verifyRoutesManifest(manifest, expectedApiUrl) {
  const errors = [];
  let expectedApiOrigin = null;
  if (expectedApiUrl?.trim()) {
    try {
      expectedApiOrigin = new URL(expectedApiUrl.trim()).origin;
    } catch {
      errors.push(`NEXT_PUBLIC_API_URL (${JSON.stringify(expectedApiUrl)}) is not a valid URL.`);
    }
  }

  const rewrites = manifest?.rewrites;
  if (!rewrites || Array.isArray(rewrites)) {
    errors.push("routes-manifest.json has no structured rewrites.beforeFiles bucket.");
    return errors;
  }

  const beforeFiles = Array.isArray(rewrites.beforeFiles) ? rewrites.beforeFiles : [];
  const redirects = Array.isArray(manifest?.redirects) ? manifest.redirects : [];

  for (const prefix of CANONICAL_PREFIXES) {
    const probePaths = [`/${prefix}`, `/${prefix}/probe`];
    const match = beforeFiles.find((rule) => probePaths.every((p) => matchesRoute(rule, p)));
    if (!match) {
      errors.push(
        `canonical proxy missing from rewrites.beforeFiles for /${prefix}/ — NEXT_PUBLIC_API_URL was absent or invalid at build time.`,
      );
      continue;
    }
    if (typeof match.destination !== "string") {
      errors.push(`beforeFiles rewrite for /${prefix}/ has no destination string.`);
      continue;
    }
    let destUrl;
    try {
      destUrl = new URL(match.destination);
    } catch {
      errors.push(
        `beforeFiles rewrite for /${prefix}/ has non-URL destination ${JSON.stringify(match.destination)}.`,
      );
      continue;
    }
    if (destUrl.protocol !== "http:" && destUrl.protocol !== "https:") {
      errors.push(
        `beforeFiles rewrite for /${prefix}/ must proxy over http(s), got ${destUrl.protocol}.`,
      );
    }
    if (!destUrl.pathname.startsWith(`/${prefix}/`)) {
      errors.push(
        `beforeFiles rewrite for /${prefix}/ points to unexpected path ${JSON.stringify(destUrl.pathname)}.`,
      );
    }
    if (expectedApiOrigin && destUrl.origin !== expectedApiOrigin) {
      errors.push(
        `beforeFiles rewrite for /${prefix}/ points to ${destUrl.origin}, expected ${expectedApiOrigin}.`,
      );
    }

    for (const redirect of redirects) {
      if (probePaths.some((p) => matchesRoute(redirect, p))) {
        errors.push(
          `redirect rule (${JSON.stringify(redirect.source ?? redirect.regex)}) matches canonical identifier path /${prefix}/.`,
        );
      }
    }
  }

  return errors;
}

export async function verifyNextEnvModule(nextEnvPath) {
  if (!existsSync(nextEnvPath)) return [];
  const mod = await import(`${pathToFileURL(nextEnvPath).href}?t=${Date.now()}`);
  const baked = [];
  for (const mode of ["production", "development", "test"]) {
    const record = mod[mode];
    if (record && typeof record === "object") {
      for (const key of Object.keys(record)) {
        baked.push(`${mode}.${key}`);
      }
    }
  }
  if (baked.length > 0) {
    return [
      `local .env values were copied into ${nextEnvPath}: ${baked.join(", ")}. Remove local .env files before building the Worker.`,
    ];
  }
  return [];
}

export async function verifyOpenNextBuild(openNextDir, expectedApiUrl) {
  const resolved = resolve(openNextDir);
  const serverFunctionsDir = join(resolved, "server-functions");
  const manifests = findFilesByName(serverFunctionsDir, "routes-manifest.json");
  if (manifests.length === 0) {
    return [
      `no routes-manifest.json found under ${serverFunctionsDir} — did opennextjs-cloudflare build run?`,
    ];
  }

  const errors = [];
  for (const manifestPath of manifests) {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      errors.push(`failed to parse ${manifestPath}: ${error.message}`);
      continue;
    }
    for (const err of verifyRoutesManifest(manifest, expectedApiUrl)) {
      errors.push(`${manifestPath}: ${err}`);
    }
  }

  const nextEnvErrors = await verifyNextEnvModule(join(resolved, "cloudflare", "next-env.mjs"));
  errors.push(...nextEnvErrors);
  return errors;
}

async function main(argv) {
  const openNextDir = argv[0] ?? "packages/frontend/.open-next";
  const errors = await verifyOpenNextBuild(openNextDir, process.env.NEXT_PUBLIC_API_URL);
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`::error::${err}`);
    }
    process.exit(1);
  }
  console.log(
    `canonical namespace proxy present in OpenNext build (${openNextDir}): /schemas /meta /registries /ns`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv.slice(2));
}
