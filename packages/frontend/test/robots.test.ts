/**
 * `robots.ts` allows the public surface and disallows the workbench only on the declared canonical
 * origin; everywhere else, including staging and every preview, it disallows everything.
 */
import robots from "@/app/robots";
import { NOINDEX_ROUTE_PREFIXES } from "@/lib/noindex-routes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(),
}));

async function mockHost(host: string | null, forwardedHost: string | null = null) {
  const { headers } = await import("next/headers");
  vi.mocked(headers).mockResolvedValue({
    get: (key: string) =>
      key === "host"
        ? host
        : key === "x-forwarded-host"
          ? forwardedHost
          : key === "x-forwarded-proto"
            ? "https"
            : null,
  } as unknown as Awaited<ReturnType<typeof headers>>);
}

// The suite must not inherit whatever platform variables the machine running it happens to export.
beforeEach(() => {
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("robots.txt", () => {
  it("allows the public surface on the canonical origin, but disallows the workbench prefixes", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: [...NOINDEX_ROUTE_PREFIXES],
    });
  });

  it("disallows the link-out step on the canonical origin, for a crawler that ignores noindex", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("rfpsear.ch");

    const file = await robots();
    const rules = file.rules as { disallow: string[] };
    expect(rules.disallow).toContain("/leaving");
  });

  it("points at this deployment's own sitemap on the canonical origin", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("rfpsear.ch");

    const file = await robots();
    expect(file.sitemap).toBe("https://rfpsear.ch/sitemap.xml");
  });

  it("disallows everything when NEXT_PUBLIC_SITE_ORIGIN is unset — the normal state off production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    await mockHost("rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(file.sitemap).toBeUndefined();
  });

  it("disallows everything on a staging alias, even though the variable is set for production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("staging.rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(file.sitemap).toBeUndefined();
  });

  it("disallows everything when NEXT_PUBLIC_SITE_ORIGIN is malformed", async () => {
    // The whole fail-closed chain, not just the helper that parses the value.
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "rfpsear.ch");
    await mockHost("rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(file.sitemap).toBeUndefined();
  });

  it("allows the public surface behind a proxy that rewrote Host", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("frontend.internal:8080", "rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: [...NOINDEX_ROUTE_PREFIXES],
    });
  });

  it("disallows everything on an unrecognized Vercel preview host", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("the-rfp-hub-git-feature-branch.vercel.app");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
  });

  it("allows the public surface on Vercel production with nothing declared", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "rfpsear.ch");
    await mockHost("rfpsear.ch");

    const file = await robots();
    expect(file.rules).toEqual({
      userAgent: "*",
      allow: "/",
      disallow: [...NOINDEX_ROUTE_PREFIXES],
    });
    expect(file.sitemap).toBe("https://rfpsear.ch/sitemap.xml");
  });

  it("disallows everything on a Vercel preview with nothing declared", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "rfpsear.ch");
    await mockHost("the-rfp-hub-git-feature-branch.vercel.app");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(file.sitemap).toBeUndefined();
  });

  it("disallows everything off Vercel with nothing declared", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    await mockHost("copy.example.org");

    const file = await robots();
    expect(file.rules).toEqual({ userAgent: "*", disallow: "/" });
  });

  it("follows the explicit variable, not Vercel's production domain, when both are present", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://mirror.example.org");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "rfpsear.ch");
    await mockHost("mirror.example.org");

    const file = await robots();
    expect(file.sitemap).toBe("https://mirror.example.org/sitemap.xml");
  });

  it("disallows everything on *.workers.dev hosts even if NEXT_PUBLIC_SITE_ORIGIN is set to production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "");
    await mockHost("rfpsearch-frontend-staging.example.workers.dev");
    expect(await robots()).toEqual({ rules: { userAgent: "*", disallow: "/" } });

    vi.stubEnv("NEXT_PUBLIC_SITE_ORIGIN", "https://rfpsear.ch");
    await mockHost("rfpsearch-frontend-production.example.workers.dev");
    const prodWorkersDev = await robots();
    expect(prodWorkersDev.rules).toEqual({ userAgent: "*", disallow: "/" });
    expect(prodWorkersDev.sitemap).toBeUndefined();
  });
});
