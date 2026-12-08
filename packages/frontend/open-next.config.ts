import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Incremental cache (KV or R2) is intentionally omitted for now: the frontend is a stateless
// browser client with no ISR pages, and `/sitemap.xml` degrades to static routes if the API is
// unreachable. Without a cache binding, `next: { revalidate }` in `src/app/sitemap.ts` is a no-op
// (~3 paginated API reads per crawl); add an R2 incremental cache here + in `wrangler.jsonc` if
// crawler volume ever warrants it.
export default {
  ...defineCloudflareConfig({}),
  buildCommand: "pnpm run build",
};
