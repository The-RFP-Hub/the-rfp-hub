/**
 * The two typefaces the generated cards draw with, read once per server process or isolate.
 *
 * Vendored under `src/assets/fonts` (OFL) because `next/font` keeps its files behind hashed
 * `/_next/static` paths a route handler cannot read at runtime, and fetching from a font CDN per
 * request would send every card request to a third party.
 *
 * On Cloudflare Workers (`workerd`), there is no local repository filesystem, so
 * `scripts/cf-postbuild.mjs` copies both fonts into `.open-next/assets/_card-fonts/` and this
 * loader reads them via Cloudflare's `ASSETS` binding. On Node.js (dev server, standalone output,
 * tests), it falls back to reading `src/assets/fonts` from disk, which `outputFileTracingIncludes`
 * in `next.config.ts` bundles into standalone output.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const INK = "#1a1917";
export const PAPER = "#fcfcfa";
export const SECONDARY = "#a8a29e";
export const CARD_FONTS_ASSET_PREFIX = "/_card-fonts";

export interface CardFonts {
  display: ArrayBuffer;
  body: ArrayBuffer;
}

interface AssetsBinding {
  fetch(input: RequestInfo | URL): Promise<Response>;
}

interface CloudflareContext {
  env?: { ASSETS?: AssetsBinding };
}

const CLOUDFLARE_CONTEXT_SYMBOL = Symbol.for("__cloudflare-context__");

let cachedFonts: CardFonts | null = null;

function getCloudflareAssetsBinding(): AssetsBinding | undefined {
  const context = (globalThis as Record<PropertyKey, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL] as
    | CloudflareContext
    | undefined;
  return context?.env?.ASSETS;
}

const FONT_DIRS = [
  join(process.cwd(), "src", "assets", "fonts"),
  join(process.cwd(), "packages", "frontend", "src", "assets", "fonts"),
];

async function readFontFromDisk(name: string): Promise<ArrayBuffer> {
  let lastError: unknown;
  for (const dir of FONT_DIRS) {
    try {
      const bytes = await readFile(join(dir, name));
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function readFontFromAssets(assets: AssetsBinding, name: string): Promise<ArrayBuffer> {
  const response = await assets.fetch(
    new Request(`https://assets.local${CARD_FONTS_ASSET_PREFIX}/${name}`),
  );
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `ASSETS fetch for ${CARD_FONTS_ASSET_PREFIX}/${name} returned HTTP ${response.status}`,
    );
  }
  return response.arrayBuffer();
}

async function readFont(name: string): Promise<ArrayBuffer> {
  const assets = getCloudflareAssetsBinding();
  if (assets) return readFontFromAssets(assets, name);
  return readFontFromDisk(name);
}

/**
 * Loads the resolved font bytes once per server process or isolate and returns slices of the cached
 * buffers. Caching resolved bytes rather than an in-flight Promise prevents concurrent requests on
 * `workerd` from sharing a request-scoped `ASSETS.fetch` I/O handle.
 */
export async function loadCardFonts(): Promise<CardFonts> {
  if (!cachedFonts) {
    const [display, body] = await Promise.all([
      readFont("LibreFranklin-800.ttf"),
      readFont("PublicSans-400.ttf"),
    ]);
    cachedFonts = { display, body };
  }
  return {
    display: cachedFonts.display.slice(0),
    body: cachedFonts.body.slice(0),
  };
}

/** Test-only: clear cached fonts so the next call re-reads from ASSETS or disk. */
export function resetCardFontsCacheForTests(): void {
  cachedFonts = null;
}
