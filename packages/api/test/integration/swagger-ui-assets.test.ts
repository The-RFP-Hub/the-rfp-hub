import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../../src/app.js";

describe("Swagger UI assets", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves the document, its static assets, and the OpenAPI JSON", async () => {
    const cases = [
      ["/v1/docs", "text/html"],
      ["/v1/docs/static/swagger-ui.css", "text/css"],
      ["/v1/docs/static/swagger-ui-bundle.js", "application/javascript"],
      ["/v1/docs/json", "application/json"],
    ] as const;

    for (const [url, mediaType] of cases) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode, url).toBe(200);
      expect(response.headers["content-type"], url).toContain(mediaType);
      expect(response.rawPayload.length, url).toBeGreaterThan(0);
    }
  });
});
