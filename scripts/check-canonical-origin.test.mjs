/**
 * The guard exists because the failure it catches is SILENT: without `NEXT_PUBLIC_SITE_ORIGIN`
 * (or Vercel system variables on external Vercel copies), a production deploy is green and the site
 * is `noindex`. Two kinds of case below: the truth table across Cloudflare/direct-env and Vercel
 * fallback inputs, plus pinning `packages/frontend/src/lib/site-origin.ts` so the guard cannot
 * drift from the frontend rule.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { EXPOSE_SETTING, presentNames, resolveCanonicalOrigin } from "./check-canonical-origin.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const script = join(repoRoot, "scripts", "check-canonical-origin.mjs");

const VERCEL_PRODUCTION = {
  VERCEL_ENV: "production",
  VERCEL_PROJECT_PRODUCTION_URL: "rfpsear.ch",
};

function runGuardFromEnv(envOverrides, args = []) {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
      env: { PATH: process.env.PATH ?? "", ...envOverrides },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    return { code: error.status, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

function runGuardFromFile(envFileText, args = []) {
  const dir = mkdtempSync(join(tmpdir(), "rfphub-canonical-origin-"));
  const path = join(dir, ".env.local");
  writeFileSync(path, envFileText);
  try {
    const stdout = execFileSync(process.execPath, [script, path, ...args], {
      env: { PATH: process.env.PATH ?? "" },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (error) {
    return { code: error.status, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

describe("resolveCanonicalOrigin", () => {
  it("resolves NEXT_PUBLIC_SITE_ORIGIN directly for Cloudflare Workers builds", () => {
    expect(
      resolveCanonicalOrigin({
        NEXT_PUBLIC_API_URL: "https://api.rfpsear.ch",
        NEXT_PUBLIC_SITE_ORIGIN: "https://rfpsear.ch/",
      }),
    ).toEqual({ origin: "https://rfpsear.ch", source: "NEXT_PUBLIC_SITE_ORIGIN" });
  });

  it("trims surrounding whitespace on NEXT_PUBLIC_SITE_ORIGIN and VERCEL_PROJECT_PRODUCTION_URL", () => {
    expect(
      resolveCanonicalOrigin({
        NEXT_PUBLIC_SITE_ORIGIN: "  https://rfpsear.ch/  ",
      }),
    ).toEqual({ origin: "https://rfpsear.ch", source: "NEXT_PUBLIC_SITE_ORIGIN" });
    expect(
      resolveCanonicalOrigin({
        NEXT_PUBLIC_SITE_ORIGIN: "   ",
      }),
    ).toEqual({ origin: null, reason: "NEXT_PUBLIC_SITE_ORIGIN is unset." });
    expect(
      resolveCanonicalOrigin({
        VERCEL_ENV: "production",
        VERCEL_PROJECT_PRODUCTION_URL: "  rfpsear.ch  ",
      }),
    ).toEqual({ origin: "https://rfpsear.ch", source: "VERCEL_PROJECT_PRODUCTION_URL" });
  });

  it("names no origin when NEXT_PUBLIC_SITE_ORIGIN is unset or empty", () => {
    expect(
      resolveCanonicalOrigin({
        NEXT_PUBLIC_API_URL: "https://api.rfpsear.ch",
        NEXT_PUBLIC_SITE_ORIGIN: "",
      }),
    ).toEqual({
      origin: null,
      reason: "NEXT_PUBLIC_SITE_ORIGIN is unset.",
    });
  });

  it("rejects a malformed NEXT_PUBLIC_SITE_ORIGIN", () => {
    const result = resolveCanonicalOrigin({ NEXT_PUBLIC_SITE_ORIGIN: "rfpsear.ch" });
    expect(result.origin).toBeNull();
    expect(result.reason).toContain("not a URL");
  });

  it("derives the origin from Vercel's production environment as fallback", () => {
    expect(resolveCanonicalOrigin(VERCEL_PRODUCTION)).toEqual({
      origin: "https://rfpsear.ch",
      source: "VERCEL_PROJECT_PRODUCTION_URL",
    });
  });

  it("names no origin on a Vercel preview", () => {
    const result = resolveCanonicalOrigin({ ...VERCEL_PRODUCTION, VERCEL_ENV: "preview" });
    expect(result.origin).toBeNull();
    expect(result.reason).toContain('not "production"');
  });

  it("names the exposure setting when Vercel production exposes no production URL", () => {
    const result = resolveCanonicalOrigin({ VERCEL_ENV: "production" });
    expect(result.origin).toBeNull();
    expect(result.reason).toContain(EXPOSE_SETTING);
  });

  it("lets an explicit value win over Vercel's production domain", () => {
    expect(
      resolveCanonicalOrigin({
        ...VERCEL_PRODUCTION,
        NEXT_PUBLIC_SITE_ORIGIN: "https://mirror.example.org/",
      }),
    ).toEqual({ origin: "https://mirror.example.org", source: "NEXT_PUBLIC_SITE_ORIGIN" });
  });

  it("refuses a malformed explicit value instead of falling back to Vercel's", () => {
    const result = resolveCanonicalOrigin({
      ...VERCEL_PRODUCTION,
      NEXT_PUBLIC_SITE_ORIGIN: "rfpsear.ch",
    });
    expect(result.origin).toBeNull();
    expect(result.reason).toContain("wins over Vercel's own variables");
  });
});

describe("presentNames", () => {
  it("excludes empty string env vars passed by GitHub Actions for unset environment vars", () => {
    expect(
      presentNames({
        NEXT_PUBLIC_API_URL: "https://api-staging.rfpsear.ch",
        NEXT_PUBLIC_GA_ID: "   ",
        NEXT_PUBLIC_SITE_ORIGIN: "",
      }),
    ).toBe("NEXT_PUBLIC_API_URL");
  });
});

describe("the guard in process-env mode (Cloudflare CI workflows)", () => {
  it("exits with code 2 on an unknown CLI flag", () => {
    const { code, stderr } = runGuardFromEnv({ NEXT_PUBLIC_SITE_ORIGIN: "https://rfpsear.ch" }, [
      "--unknown",
    ]);
    expect(code).toBe(2);
    expect(stderr).toContain("Usage:");
  });
  it("passes production check when NEXT_PUBLIC_SITE_ORIGIN is set", () => {
    const { code, stdout } = runGuardFromEnv({
      NEXT_PUBLIC_API_URL: "https://api.rfpsear.ch",
      NEXT_PUBLIC_SITE_ORIGIN: "https://rfpsear.ch",
    });
    expect(code).toBe(0);
    expect(stdout).toContain("canonical origin: https://rfpsear.ch (from NEXT_PUBLIC_SITE_ORIGIN)");
  });

  it("fails production check when NEXT_PUBLIC_SITE_ORIGIN is unset or empty, withholding values", () => {
    const { code, stderr } = runGuardFromEnv({
      NEXT_PUBLIC_API_URL: "https://api.rfpsear.ch",
      NEXT_PUBLIC_GA_ID: "G-SECRET",
      NEXT_PUBLIC_SITE_ORIGIN: "",
    });
    expect(code).toBe(1);
    expect(stderr).toContain("::error::");
    expect(stderr).toContain("NEXT_PUBLIC_SITE_ORIGIN is unset");
    expect(stderr).toContain(
      "Present variable names: NEXT_PUBLIC_API_URL, NEXT_PUBLIC_GA_ID (values withheld)",
    );
    expect(stderr).not.toContain("G-SECRET");
    expect(stderr).not.toContain("api.rfpsear.ch");
  });

  it("fails production check when NEXT_PUBLIC_SITE_ORIGIN is malformed", () => {
    const { code, stderr } = runGuardFromEnv({
      NEXT_PUBLIC_API_URL: "https://api.rfpsear.ch",
      NEXT_PUBLIC_SITE_ORIGIN: "rfpsear.ch",
    });
    expect(code).toBe(1);
    expect(stderr).toContain("not a URL");
  });

  it("passes --expect none for staging when NEXT_PUBLIC_SITE_ORIGIN is empty", () => {
    const { code, stdout } = runGuardFromEnv(
      {
        NEXT_PUBLIC_API_URL: "https://api-staging.rfpsear.ch",
        NEXT_PUBLIC_SITE_ORIGIN: "",
      },
      ["--expect", "none"],
    );
    expect(code).toBe(0);
    expect(stdout).toContain("canonical origin: none");
  });

  it("fails --expect none when staging accidentally sets NEXT_PUBLIC_SITE_ORIGIN", () => {
    const { code, stderr } = runGuardFromEnv(
      {
        NEXT_PUBLIC_API_URL: "https://api-staging.rfpsear.ch",
        NEXT_PUBLIC_SITE_ORIGIN: "https://staging.rfpsear.ch",
      },
      ["--expect", "none"],
    );
    expect(code).toBe(1);
    expect(stderr).toContain("would index itself and compete with production");
  });
});

describe("the guard in env-file mode", () => {
  it("passes and prints the resolved origin from an env file", () => {
    const { code, stdout } = runGuardFromFile(
      'VERCEL_ENV="production"\nVERCEL_PROJECT_PRODUCTION_URL="rfpsear.ch"\n',
    );
    expect(code).toBe(0);
    expect(stdout).toContain(
      "canonical origin: https://rfpsear.ch (from VERCEL_PROJECT_PRODUCTION_URL)",
    );
  });

  it("says which variables were present, and never their values, when production names no URL", () => {
    const { code, stderr } = runGuardFromFile(
      'VERCEL="1"\nVERCEL_ENV="production"\nVERCEL_TARGET_ENV="production"\nNEXT_PUBLIC_API_URL="https://api.rfpsear.ch"\nNEXT_PUBLIC_GA_ID="G-SECRET"\n',
    );
    expect(code).toBe(1);
    expect(stderr).toContain("VERCEL_PROJECT_PRODUCTION_URL is absent");
    expect(stderr).toContain(
      "Present variable names: NEXT_PUBLIC_API_URL, NEXT_PUBLIC_GA_ID, VERCEL, VERCEL_ENV, VERCEL_TARGET_ENV (values withheld)",
    );
    expect(stderr).not.toContain("G-SECRET");
    expect(stderr).not.toContain("api.rfpsear.ch");
  });

  it("exits 2, distinctly from a failed assertion, when an explicit env-file is unreadable", () => {
    let code;
    let stderr = "";
    try {
      execFileSync(process.execPath, [script, join(tmpdir(), "definitely-absent.env")], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      code = 0;
    } catch (error) {
      code = error.status;
      stderr = error.stderr ?? "";
    }
    expect(code).toBe(2);
    expect(stderr).toContain("::error::cannot read");
  });
});

describe("the frontend's own rule, pinned", () => {
  const source = readFileSync(
    join(repoRoot, "packages", "frontend", "src", "lib", "site-origin.ts"),
    "utf8",
  );

  it("still reads exactly the three variables this guard reasons about", () => {
    expect(source).toContain("process.env.NEXT_PUBLIC_SITE_ORIGIN");
    expect(source).toContain('process.env.VERCEL_ENV !== "production"');
    expect(source).toContain("process.env.VERCEL_PROJECT_PRODUCTION_URL");
  });

  it("still lets the explicit variable short-circuit the Vercel fallback", () => {
    expect(source).toContain("process.env.NEXT_PUBLIC_SITE_ORIGIN || vercelProductionOrigin()");
  });
});
