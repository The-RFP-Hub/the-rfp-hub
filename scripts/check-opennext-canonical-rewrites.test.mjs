import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CANONICAL_PREFIXES,
  verifyOpenNextBuild,
  verifyRoutesManifest,
} from "./check-opennext-canonical-rewrites.mjs";

function makeValidManifest(apiOrigin = "https://api.example.com") {
  return {
    rewrites: {
      beforeFiles: CANONICAL_PREFIXES.map((prefix) => ({
        source: `/${prefix}/:path*`,
        destination: `${apiOrigin}/${prefix}/:path*`,
        regex: `^/${prefix}(?:/((?:[^/]+?)(?:/(?:[^/]+?))*))?(?:/)?$`,
      })),
      afterFiles: [],
      fallback: [],
    },
    redirects: [
      {
        source: "/:path((?!(?:schemas|meta|registries|ns)(?:/|$)).*)",
        destination: "https://rfpsear.ch/:path",
        regex: "^/(?!(?:schemas|meta|registries|ns)(?:/|$)).*$",
      },
    ],
  };
}

describe("verifyRoutesManifest", () => {
  it("passes when all four canonical prefixes are in beforeFiles and MOVED_HOSTS excludes them", () => {
    expect(
      verifyRoutesManifest(
        makeValidManifest("https://api.example.com"),
        "https://api.example.com/v1",
      ),
    ).toEqual([]);
  });

  it("fails when any canonical prefix is missing from beforeFiles", () => {
    const manifest = makeValidManifest();
    manifest.rewrites.beforeFiles = manifest.rewrites.beforeFiles.filter(
      (r) => !r.source.includes("/ns/"),
    );
    const errors = verifyRoutesManifest(manifest, "https://api.example.com");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("/ns/");
  });

  it("fails when beforeFiles points to a different origin than NEXT_PUBLIC_API_URL", () => {
    const errors = verifyRoutesManifest(
      makeValidManifest("https://api-staging.example.com"),
      "https://api.example.com",
    );
    expect(errors.length).toBe(4);
    expect(errors[0]).toContain("expected https://api.example.com");
  });

  it("fails when a redirect rule matches a canonical prefix", () => {
    const manifest = makeValidManifest();
    manifest.redirects.push({
      source: "/schemas/:path*",
      destination: "https://elsewhere.example.com/schemas/:path*",
      regex: "^/schemas(?:/.*)?$",
    });
    const errors = verifyRoutesManifest(manifest, "https://api.example.com");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("redirect rule");
    expect(errors[0]).toContain("/schemas/");
  });
});

describe("verifyOpenNextBuild", () => {
  it("validates routes-manifest.json and clean next-env.mjs inside an .open-next directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rfphub-opennext-check-"));
    try {
      const nextDir = join(dir, "server-functions", "default", "packages", "frontend", ".next");
      mkdirSync(nextDir, { recursive: true });
      writeFileSync(join(nextDir, "routes-manifest.json"), JSON.stringify(makeValidManifest()));

      const cfDir = join(dir, "cloudflare");
      mkdirSync(cfDir, { recursive: true });
      writeFileSync(
        join(cfDir, "next-env.mjs"),
        "export const production = {};\nexport const development = {};\nexport const test = {};\n",
      );

      await expect(verifyOpenNextBuild(dir, "https://api.example.com")).resolves.toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when next-env.mjs contains baked .env values", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rfphub-opennext-env-"));
    try {
      const nextDir = join(dir, "server-functions", "default", ".next");
      mkdirSync(nextDir, { recursive: true });
      writeFileSync(join(nextDir, "routes-manifest.json"), JSON.stringify(makeValidManifest()));

      const cfDir = join(dir, "cloudflare");
      mkdirSync(cfDir, { recursive: true });
      writeFileSync(
        join(cfDir, "next-env.mjs"),
        'export const production = {"NEXT_PUBLIC_API_URL":"https://api.example.com"};\nexport const development = {};\nexport const test = {};\n',
      );

      const errors = await verifyOpenNextBuild(dir, "https://api.example.com");
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("production.NEXT_PUBLIC_API_URL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails when routes-manifest.json is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rfphub-opennext-missing-"));
    try {
      const errors = await verifyOpenNextBuild(dir, "https://api.example.com");
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("no routes-manifest.json found");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
