/**
 * @vitest-environment node
 */
import {
  CARD_FONTS_ASSET_PREFIX,
  loadCardFonts,
  resetCardFontsCacheForTests,
} from "@/lib/card-fonts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ASSET_HEADERS,
  CARD_FONTS_ASSET_PREFIX as POSTBUILD_CARD_FONTS_ASSET_PREFIX,
} from "../scripts/cf-postbuild.mjs";

const CLOUDFLARE_CONTEXT_SYMBOL = Symbol.for("__cloudflare-context__");

function sfntTag(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer, 0, 4);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

describe("loadCardFonts", () => {
  beforeEach(() => {
    resetCardFontsCacheForTests();
    delete (globalThis as Record<PropertyKey, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL];
  });

  afterEach(() => {
    resetCardFontsCacheForTests();
    delete (globalThis as Record<PropertyKey, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL];
  });

  it("reads the vendored TTF fonts from disk on Node.js", async () => {
    const { display, body } = await loadCardFonts();
    expect(display.byteLength).toBeGreaterThan(10_000);
    expect(body.byteLength).toBeGreaterThan(10_000);
    // TrueType sfnt magic bytes: 00 01 00 00
    expect(sfntTag(display)).toBe("00010000");
    expect(sfntTag(body)).toBe("00010000");
  });

  it("reads from Cloudflare's ASSETS binding when present and caches resolved bytes", async () => {
    const displayBytes = new Uint8Array([0, 1, 0, 0, 1, 2, 3, 4]);
    const bodyBytes = new Uint8Array([0, 1, 0, 0, 5, 6, 7, 8]);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === `${CARD_FONTS_ASSET_PREFIX}/LibreFranklin-800.ttf`) {
        return new Response(displayBytes, { status: 200 });
      }
      if (url.pathname === `${CARD_FONTS_ASSET_PREFIX}/PublicSans-400.ttf`) {
        return new Response(bodyBytes, { status: 200 });
      }
      return new Response("missing", { status: 404 });
    });

    (globalThis as Record<PropertyKey, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL] = {
      env: { ASSETS: { fetch: fetchMock } },
    };

    const first = await loadCardFonts();
    expect(Array.from(new Uint8Array(first.display))).toEqual(Array.from(displayBytes));
    expect(Array.from(new Uint8Array(first.body))).toEqual(Array.from(bodyBytes));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Second call uses cached resolved buffers without hitting ASSETS again.
    const second = await loadCardFonts();
    expect(Array.from(new Uint8Array(second.display))).toEqual(Array.from(displayBytes));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(second.display).not.toBe(first.display);
  });

  it("does not cache failures when ASSETS returns non-200", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0, 1, 0, 0]), { status: 200 }))
      .mockResolvedValueOnce(new Response(new Uint8Array([0, 1, 0, 0]), { status: 200 }));

    (globalThis as Record<PropertyKey, unknown>)[CLOUDFLARE_CONTEXT_SYMBOL] = {
      env: { ASSETS: { fetch: fetchMock } },
    };

    await expect(loadCardFonts()).rejects.toThrow("HTTP 500");
    const recovered = await loadCardFonts();
    expect(recovered.display.byteLength).toBe(4);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("keeps CARD_FONTS_ASSET_PREFIX and static asset security headers aligned with cf-postbuild.mjs", () => {
    expect(POSTBUILD_CARD_FONTS_ASSET_PREFIX).toBe(CARD_FONTS_ASSET_PREFIX);
    expect(ASSET_HEADERS).toContain("/*\n");
    expect(ASSET_HEADERS).toContain("Referrer-Policy: strict-origin-when-cross-origin");
    expect(ASSET_HEADERS).toContain("X-Content-Type-Options: nosniff");
    expect(ASSET_HEADERS).toContain("X-Frame-Options: DENY");
    expect(ASSET_HEADERS).toContain(
      "Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
    expect(ASSET_HEADERS).toContain("/_next/static/*");
    expect(ASSET_HEADERS).toContain("Cache-Control: public, max-age=31536000, immutable");
  });
});
