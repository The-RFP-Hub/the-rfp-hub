// Assert, BEFORE the frontend build runs, that the build environment names a canonical origin —
// or, for staging/preview, that it names none.
//
// `packages/frontend/src/lib/site-origin.ts` decides indexing from `NEXT_PUBLIC_SITE_ORIGIN`
// (required for Cloudflare Workers production, unset for staging) and retains a fallback to
// Vercel's `VERCEL_ENV` + `VERCEL_PROJECT_PRODUCTION_URL` for external Vercel copies.
// `robots.ts`, `sitemap.ts` and `root-metadata.ts` are fail-closed by design, so an omitted or
// malformed production origin deploys green with `noindex` and `Disallow: /`. This makes that
// failure loud before the build instead.
//
// Usage:
//   node scripts/check-canonical-origin.mjs [env-file] [--expect origin|none]
// Reads `process.env` when `<env-file>` is omitted; parses `<env-file>` when provided.
// Exit: 0 the expectation held; 1 it did not; 2 usage error or unreadable env file.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "./env-to-container-env.mjs";

export const EXPOSE_SETTING =
  'Vercel → Project → Settings → Environment Variables → "Automatically expose System Environment Variables"';

/**
 * The same decision `canonicalSiteOrigin()` makes, kept deliberately separate: this runs in CI
 * without a bundler or workspace build. `scripts/check-canonical-origin.test.mjs` pins the
 * frontend's own source against it so the two cannot drift.
 */
export function resolveCanonicalOrigin(env) {
  const explicit = env.NEXT_PUBLIC_SITE_ORIGIN?.trim();
  if (explicit) {
    const origin = toOrigin(explicit);
    if (origin) return { origin, source: "NEXT_PUBLIC_SITE_ORIGIN" };
    return {
      origin: null,
      reason: env.VERCEL_ENV
        ? `NEXT_PUBLIC_SITE_ORIGIN is set to ${JSON.stringify(explicit)}, which is not a URL. It wins over Vercel's own variables, so nothing else is consulted.`
        : `NEXT_PUBLIC_SITE_ORIGIN is set to ${JSON.stringify(explicit)}, which is not a URL.`,
    };
  }
  if (!env.VERCEL_ENV) {
    return {
      origin: null,
      reason: "NEXT_PUBLIC_SITE_ORIGIN is unset.",
    };
  }
  if (env.VERCEL_ENV !== "production") {
    return {
      origin: null,
      reason: `VERCEL_ENV is ${JSON.stringify(env.VERCEL_ENV)}, not "production".`,
    };
  }
  const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (!host) {
    return {
      origin: null,
      reason: `VERCEL_ENV is "production" but VERCEL_PROJECT_PRODUCTION_URL is absent — check ${EXPOSE_SETTING}.`,
    };
  }
  const origin = toOrigin(`https://${host}`);
  return origin
    ? { origin, source: "VERCEL_PROJECT_PRODUCTION_URL" }
    : {
        origin: null,
        reason: `VERCEL_PROJECT_PRODUCTION_URL is ${JSON.stringify(host)}, which is not a host name.`,
      };
}

/** Which non-empty build variables were present, so the log names what arrived without leaking values. */
export function presentNames(env) {
  const names = Object.keys(env)
    .filter(
      (name) =>
        Boolean(env[name]?.trim()) &&
        (name === "VERCEL" || name.startsWith("VERCEL_") || name.startsWith("NEXT_PUBLIC_")),
    )
    .sort();
  return names.length > 0 ? names.join(", ") : "(none of NEXT_PUBLIC_*, VERCEL*)";
}

function toOrigin(value) {
  try {
    const { origin } = new URL(value);
    return origin === "null" ? null : origin;
  } catch {
    return null;
  }
}

function main(argv) {
  let expect = "origin";
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--expect") {
      expect = argv[++i];
    } else if (argv[i].startsWith("-")) {
      expect = undefined;
      break;
    } else {
      positionals.push(argv[i]);
    }
  }
  if (positionals.length > 1 || (expect !== "origin" && expect !== "none")) {
    console.error(
      "Usage: node scripts/check-canonical-origin.mjs [env-file] [--expect origin|none]",
    );
    process.exit(2);
  }

  const path = positionals[0];
  let env = process.env;
  if (path) {
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch (error) {
      console.error(`::error::cannot read ${path} (${error.message})`);
      process.exit(2);
    }
    env = parseEnv(text);
  }

  const result = resolveCanonicalOrigin(env);

  if (expect === "none") {
    if (result.origin) {
      console.error(
        `::error::this environment claims ${result.origin} as its canonical origin (from ${result.source}), so the deployment would index itself and compete with production. Remove NEXT_PUBLIC_SITE_ORIGIN from it.`,
      );
      process.exit(1);
    }
    console.log(`canonical origin: none — ${result.reason} Fail-closed: noindex, Disallow: /`);
    return;
  }

  if (!result.origin) {
    console.error(
      `::error::this build would ship a production frontend that asks search engines not to index it. ${result.reason} Fix it by setting NEXT_PUBLIC_SITE_ORIGIN on the production GitHub Environment to this deployment's canonical public origin (for example https://rfpsear.ch). Present variable names: ${presentNames(env)} (values withheld).`,
    );
    process.exit(1);
  }
  console.log(`canonical origin: ${result.origin} (from ${result.source})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
