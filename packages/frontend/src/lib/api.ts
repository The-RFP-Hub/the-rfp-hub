import type { PublisherStatus } from "./presentation";
/**
 * THE ONLY MODULE THAT KNOWS THE API EXISTS.
 *
 * Every network call in this package goes through `createApiClient`. That is not tidiness: it is
 * what makes three properties checkable in one place instead of on every page.
 *
 *   1. The bearer token is attached HERE, from the caller's own stored session, and nowhere else. No
 *      page composes an `Authorization` header, so none can leak one into a third-party request.
 *   2. A failure is an `ApiError` with the API's own machine-readable `error` code, whatever went
 *      wrong — a 400 with a humanized field report, a 401, a 409 naming another entry, a body that
 *      is not JSON, or a transport failure. Pages branch on the code; they never parse a message.
 *   3. The base URL is read once. A component cannot accidentally talk to a different origin than
 *      the one the Content-Security-Policy allows.
 *
 * It is deliberately not a data-fetching library. There is no cache, no retry and no revalidation:
 * a publisher acting on numbers wants to know when they were read, and a silent retry of a POST
 * that already succeeded is a duplicate submission.
 */
import type {
  AccountList,
  AccountSummary,
  ApiErrorBody,
  ApiKey,
  ApiKeyCreated,
  ApiKeyList,
  ApiKeyScope,
  AuditTrail,
  ClaimList,
  ClaimResult,
  ClaimStatus,
  ClosingSoonList,
  DuplicateList,
  DuplicatePair,
  DuplicatePairList,
  DuplicateStatus,
  Health,
  InsightsSeries,
  InsightsSummary,
  ManagedOpportunity,
  ManagedOpportunityList,
  Me,
  MembershipInvite,
  MembershipInviteList,
  MembershipResult,
  MergeResult,
  Notification,
  NotificationList,
  NotificationReadAll,
  OpenConfirmation,
  Opportunity,
  OrgRole,
  OrganizationList,
  OrganizationSummary,
  OwnedDuplicateList,
  PaginatedOpportunities,
  PublisherList,
  ReviewDecision,
  ReviewStatus,
  SubmissionResult,
  VerificationRun,
} from "./types";

/**
 * A failed call, whatever the layer it failed at.
 *
 * `status: 0` is the transport failure — DNS, TLS, a blocked cross-origin request, an offline
 * browser. It is kept distinct from an HTTP status so a page can say "the API could not be
 * reached" rather than inventing a server error the server never sent.
 */
export class ApiError extends Error {
  readonly status: number;
  /** The API's snake_case code (`validation_failed`, `survivor_already_merged`, …). */
  readonly code: string;
  /** The humanized, field-by-field report from a Standard validation failure. Empty otherwise. */
  readonly details: string[];
  /** Structured field locations from a validation failure. Empty on older/error-only responses. */
  readonly issues: NonNullable<ApiErrorBody["issues"]>;
  /** Set on `survivor_already_merged`: the entry that really survived, for a link-out. */
  readonly survivorId: string | undefined;
  /** Set on the public detail route's `opportunity_merged` 404. */
  readonly mergedInto: { id: string; title: string } | undefined;
  /** Whole seconds from a `Retry-After` header, when the response carried a readable one. */
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    extra?: Partial<ApiErrorBody>,
    retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = extra?.errors ?? [];
    this.issues = extra?.issues ?? [];
    this.survivorId = extra?.survivorId;
    this.mergedInto = extra?.mergedInto;
    this.retryAfterSeconds = retryAfterSeconds;
  }

  /** The session is gone or was never presented. Pages offer a login rather than an error. */
  get isUnauthenticated(): boolean {
    return this.status === 401;
  }

  /** Authenticated, but this account may not do it. A different message, and never a retry. */
  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** Refused for asking too often. A page must not offer an immediate retry: it would be refused. */
  get isRateLimited(): boolean {
    return this.status === 429;
  }
}

/** A count or an HTTP date; an unreadable value is `undefined` rather than a guess. */
function retryAfterSeconds(header: string | null): number | undefined {
  const raw = header?.trim();
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

export type TokenSource = () => Promise<string | null>;

export interface ApiClientOptions {
  baseUrl: string;
  /** Returns the caller's stored session token, or null when they are not logged in. */
  getToken?: TokenSource;
  /** Injected in tests. Production passes nothing and gets the browser's `fetch`. */
  fetchImpl?: typeof fetch;
}

type Query = Record<string, string | number | boolean | undefined>;

/**
 * The querystring of `GET /v1/opportunities`, as far as the public browse surface uses it.
 *
 * A `type` rather than an `interface` on purpose: only a type alias is assignable to `Query`'s index
 * signature, and being assignable to it is what stops a page inventing a parameter. That matters
 * more here than anywhere else in this client — the list endpoint validates its querystring with
 * `additionalProperties: false` and answers a misspelled filter with a 400, never with a silently
 * ignored one. Every member below is a parameter the endpoint actually declares.
 *
 * The list filters accept a comma-separated list as well as a single value; the browse UI sends one
 * value at a time, and the wire form is the same either way.
 */
/**
 * The querystring of `GET /v1/organizations/:slug/opportunities`.
 *
 * A `type` rather than an `interface`, for the same reason as `DirectoryQuery` below: only a type
 * alias is assignable to `Query`'s index signature, and the endpoint validates with
 * `additionalProperties: false`.
 */
export type OrganizationOpportunityQuery = {
  reviewStatus?: ReviewStatus;
  page?: number;
  limit?: number;
};

/**
 * The body of `PATCH /v1/organizations/:slug` — every member optional, nothing else accepted.
 *
 * `null` is a real value here and means "clear it", which is why the nullable members are typed as
 * `string | null` rather than left off: omitting a key and sending `null` for it are different
 * instructions, and a form that could only omit could never empty a website field.
 */
export interface OrganizationPatch {
  name?: string;
  description?: string | null;
  website?: string | null;
  logoUrl?: string | null;
  bannerUrl?: string | null;
  ecosystems?: string[];
}

export type DirectoryQuery = {
  /** Free text over title, summary, description and categories. */
  q?: string;
  fundingType?: string;
  status?: string;
  ecosystem?: string;
  category?: string;
  /** Organization slug — matches any operating OR sponsoring organization. */
  organization?: string;
  /** Raw text when the address bar carried something else, so the endpoint names it in a 400. */
  minAward?: number | string;
  maxAward?: number | string;
  /** RFC 3339 instants, compared against the derived `nextDeadlineAt`. */
  deadlineAfter?: string;
  deadlineBefore?: string;
  sort?: string;
  order?: "asc" | "desc";
  page?: number;
  limit?: number;
};

/**
 * The measurable link-out for an entry.
 *
 * A dashboard that linked straight to `applicationUrl` would make its own analytics tab lie: the
 * click counters only move when the hop goes through the API. Every "open" button in this package
 * uses this.
 */
export function linkOutUrl(baseUrl: string, id: string, kind: "apply" | "source"): string {
  return `${baseUrl}/v1/r/${encodeURIComponent(id)}/${kind}`;
}

function queryString(query: Query | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const rendered = params.toString();
  return rendered ? `?${rendered}` : "";
}

export function createApiClient(options: ApiClientOptions) {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const doFetch = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

  async function request<T>(
    method: string,
    path: string,
    init?: { query?: Query; body?: unknown },
  ): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (init?.body !== undefined) headers["content-type"] = "application/json";

    // A token is attached when there is one. Public routes work without it, and asking for one on
    // every call would force a login prompt on a page that does not need it.
    const token = options.getToken ? await options.getToken() : null;
    if (token) headers.authorization = `Bearer ${token}`;

    let response: Response;
    try {
      response = await doFetch(`${baseUrl}${path}${queryString(init?.query)}`, {
        method,
        headers,
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
        // Credentials stay header-borne. The API's CORS policy is `origin: *` with
        // `credentials: false` precisely because no cookie is ever sent; sending one would break
        // that invariant from this side.
        credentials: "omit",
      });
    } catch (cause) {
      throw new ApiError(
        0,
        "network_error",
        `Could not reach the API at ${baseUrl}. ${cause instanceof Error ? cause.message : ""}`.trim(),
      );
    }

    if (response.status === 204) return undefined as T;

    const text = await response.text();
    let parsed: unknown;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new ApiError(
          response.status,
          "invalid_response",
          `The API returned ${response.status} with a body that is not JSON.`,
        );
      }
    }

    if (!response.ok) {
      const body = (parsed ?? {}) as ApiErrorBody;
      throw new ApiError(
        response.status,
        body.error ?? "http_error",
        body.message ?? `Request failed with status ${response.status}.`,
        body,
        retryAfterSeconds(response.headers.get("retry-after")),
      );
    }
    return parsed as T;
  }

  return {
    baseUrl,

    // ── identity ────────────────────────────────────────────────────────────────
    me: {
      opportunityAccess: (id: string) =>
        request<{
          canViewManagement: boolean;
          canEdit: boolean;
          canAssumeSubmission: boolean;
          canAssignSubmission: boolean;
          canClaim: boolean;
        }>("GET", `/v1/me/opportunities/${encodeURIComponent(id)}/access`),
      get: () => request<Me>("GET", "/v1/me"),
      update: (body: { handle?: string | null; displayName?: string | null }) =>
        request<Me>("PATCH", "/v1/me", { body }),
      opportunities: (query?: {
        id?: string;
        reviewStatus?: ReviewStatus;
        publisherStatus?: PublisherStatus;
        page?: number;
        limit?: number;
      }) => request<ManagedOpportunityList>("GET", "/v1/me/opportunities", { query }),
      /** The one route that serves an owner their own pending or rejected record in full. */
      opportunity: (id: string) =>
        request<Opportunity>("GET", `/v1/me/opportunities/${encodeURIComponent(id)}`),
      duplicates: () => request<OwnedDuplicateList>("GET", "/v1/me/duplicates"),
      notifications: (query?: { unread?: boolean; page?: number; limit?: number }) =>
        request<NotificationList>("GET", "/v1/me/notifications", { query }),
      readNotification: (id: number) =>
        request<Notification>("POST", `/v1/me/notifications/${id}/read`),
      readAllNotifications: () =>
        request<NotificationReadAll>("POST", "/v1/me/notifications/read-all"),
    },

    keys: {
      list: () => request<ApiKeyList>("GET", "/v1/keys"),
      create: (body: { name?: string | null; scopes?: ApiKeyScope[]; expiresAt?: string | null }) =>
        request<ApiKeyCreated>("POST", "/v1/keys", { body }),
      revoke: (id: number) => request<ApiKey>("DELETE", `/v1/keys/${id}`),
    },

    // ── writes ──────────────────────────────────────────────────────────────────
    opportunities: {
      claimStatus: (id: string) =>
        request<{ canClaim: boolean }>(
          "GET",
          `/v1/opportunities/${encodeURIComponent(id)}/claim-status`,
        ),
      assumeSubmission: (id: string) =>
        request<Opportunity>("POST", `/v1/opportunities/${encodeURIComponent(id)}/submitter`),
      create: (document: unknown, options?: { attribution: "unassigned" }) =>
        request<SubmissionResult>("POST", "/v1/opportunities", { body: document, query: options }),
      replace: (id: string, document: unknown) =>
        request<SubmissionResult>("PUT", `/v1/opportunities/${encodeURIComponent(id)}`, {
          body: document,
        }),
      claim: (id: string, body: { organizationSlug: string; note?: string | null }) =>
        request<ClaimResult>("POST", `/v1/opportunities/${encodeURIComponent(id)}/claim`, { body }),
      audit: (id: string) =>
        request<AuditTrail>("GET", `/v1/opportunities/${encodeURIComponent(id)}/audit`),
      duplicates: (id: string) =>
        request<DuplicateList>("GET", `/v1/opportunities/${encodeURIComponent(id)}/duplicates`),
      verification: (id: string) =>
        request<VerificationRun>("GET", `/v1/opportunities/${encodeURIComponent(id)}/verification`),
    },

    // ── insights ────────────────────────────────────────────────────────────────
    insights: {
      forOpportunity: (id: string, days?: number) =>
        request<InsightsSeries>("GET", `/v1/insights/opportunities/${encodeURIComponent(id)}`, {
          query: { days },
        }),
      summary: (days?: number) =>
        request<InsightsSummary>("GET", "/v1/insights/me/summary", { query: { days } }),
    },

    // ── review (T3) ─────────────────────────────────────────────────────────────
    review: {
      opportunities: (query?: {
        id?: string;
        reviewStatus?: ReviewStatus;
        page?: number;
        limit?: number;
      }) => request<ManagedOpportunityList>("GET", "/v1/review/opportunities", { query }),
      /** One entry in full, entitled by ROLE rather than by ownership. See `loadOpportunity`. */
      opportunity: (id: string) =>
        request<Opportunity>("GET", `/v1/review/opportunities/${encodeURIComponent(id)}`),
      approve: (id: string, reason?: string | null) =>
        request<ReviewDecision>(
          "POST",
          `/v1/review/opportunities/${encodeURIComponent(id)}/approve`,
          {
            body: { reason: reason ?? null },
          },
        ),
      reject: (id: string, reason?: string | null) =>
        request<ReviewDecision>(
          "POST",
          `/v1/review/opportunities/${encodeURIComponent(id)}/reject`,
          {
            body: { reason: reason ?? null },
          },
        ),
      setListed: (id: string, isListed: boolean) =>
        request<ReviewDecision>("PATCH", `/v1/review/opportunities/${encodeURIComponent(id)}`, {
          body: { isListed },
        }),
      verifySource: (id: string) =>
        request<VerificationRun>(
          "POST",
          `/v1/review/opportunities/${encodeURIComponent(id)}/verify`,
        ),
      /** Live listings the staleness job will close for inactivity within `days` (default 30). */
      closingSoon: (query?: { days?: number; limit?: number }) =>
        request<ClosingSoonList>("GET", "/v1/review/closing-soon", { query }),
      /**
       * "I checked by hand, still open": refreshes the listing's staleness clock and nothing else.
       * The note goes into the audit trail as the reason; without one the API records a default.
       */
      confirmOpen: (id: string, note?: string | null) =>
        request<OpenConfirmation>(
          "POST",
          `/v1/review/opportunities/${encodeURIComponent(id)}/confirm-open`,
          { body: { note: note ?? null } },
        ),
      duplicates: (query?: { status?: DuplicateStatus; limit?: number }) =>
        request<DuplicatePairList>("GET", "/v1/review/duplicates", { query }),
      confirmDuplicate: (pairId: number) =>
        request<DuplicatePair>("POST", `/v1/review/duplicates/${pairId}/confirm`),
      dismissDuplicate: (pairId: number) =>
        request<DuplicatePair>("POST", `/v1/review/duplicates/${pairId}/dismiss`),
      reopenDuplicate: (pairId: number) =>
        request<DuplicatePair>("POST", `/v1/review/duplicates/${pairId}/reopen`),
      /** `fields` is omitted by default: a merge copies nothing unless a reviewer asks it to. */
      mergeDuplicate: (pairId: number, body: { survivorId: string; fields?: string[] }) =>
        request<MergeResult>("POST", `/v1/review/duplicates/${pairId}/merge`, { body }),
      claims: (query?: { status?: ClaimStatus }) =>
        request<ClaimList>("GET", "/v1/review/claims", { query }),
      /** Approval also verifies the organization and grants the claimant access. */
      approveClaim: (claimId: number, directoryDigest?: string) =>
        request<ClaimResult>("POST", `/v1/review/claims/${claimId}/approve`, {
          // Older APIs require this field; it never exposes a verification choice in the UI.
          // The digest only when the API sent one: an older API's closed body schema refuses it.
          body: { verifyOrganization: true, ...(directoryDigest ? { directoryDigest } : {}) },
        }),
      rejectClaim: (claimId: number) =>
        request<ClaimResult>("POST", `/v1/review/claims/${claimId}/reject`),
      accounts: (query?: { q?: string; limit?: number }) =>
        request<AccountList>("GET", "/v1/review/accounts", { query }),
      organizations: (query?: { q?: string; verified?: boolean; limit?: number }) =>
        request<OrganizationList>("GET", "/v1/review/organizations", { query }),
      verifyOrganization: (slug: string, directoryDigest?: string) =>
        request<OrganizationSummary>(
          "POST",
          `/v1/review/organizations/${encodeURIComponent(slug)}/verify`,
          directoryDigest ? { body: { directoryDigest } } : undefined,
        ),
      unverifyOrganization: (slug: string) =>
        request<OrganizationSummary>(
          "POST",
          `/v1/review/organizations/${encodeURIComponent(slug)}/unverify`,
        ),
      grantMembership: (slug: string, body: { accountId: number; role?: string }) =>
        request<MembershipResult>(
          "POST",
          `/v1/review/organizations/${encodeURIComponent(slug)}/members`,
          { body },
        ),
      membershipInvites: (slug: string) =>
        request<MembershipInviteList>(
          "GET",
          `/v1/review/organizations/${encodeURIComponent(slug)}/invites`,
        ),
      inviteMembership: (slug: string, body: { email: string; role?: string }) =>
        request<MembershipInvite>(
          "POST",
          `/v1/review/organizations/${encodeURIComponent(slug)}/invites`,
          { body },
        ),
      revokeMembershipInvite: (slug: string, inviteId: number) =>
        request<MembershipInvite>(
          "DELETE",
          `/v1/review/organizations/${encodeURIComponent(slug)}/invites/${inviteId}`,
        ),
    },

    /**
     * AN ORGANIZATION ACTING ON ITSELF — a different authority from `review` above, and the reason
     * these four are their own group rather than more members of it.
     *
     * `review.*` is Hub staff deciding about anybody. These are a MEMBER deciding about their own
     * namespace, and the API scopes them accordingly: an id filed under another organization answers
     * 404 rather than 403, so this cannot be used to enumerate somebody else's queue.
     *
     * The two gates differ on purpose and the difference is the whole model:
     *   - `opportunities` needs ANY membership. Verification governs publishing, not visibility, so
     *     an unverified organization can still see what has been filed in its name.
     *   - `approve` and `reject` need a membership on a VERIFIED organization, and are SESSION-ONLY.
     *     Approving publishes unreviewed content to the world, which is exactly the power a leaked
     *     API key must never hold.
     */
    organizations: {
      opportunities: (slug: string, query?: OrganizationOpportunityQuery) =>
        request<ManagedOpportunityList>(
          "GET",
          `/v1/organizations/${encodeURIComponent(slug)}/opportunities`,
          { query },
        ),
      approve: (slug: string, id: string) =>
        request<ReviewDecision>(
          "POST",
          `/v1/organizations/${encodeURIComponent(slug)}/opportunities/${encodeURIComponent(id)}/approve`,
        ),
      /**
       * `reason` is REQUIRED by the API, not optional-with-a-default, and the asymmetry with
       * `approve` is deliberate on their side: anyone may submit a listing ABOUT an organization, so
       * an organization refusing one in its own namespace is a conflict of interest. The written
       * reason is the counterweight — it is shown to the submitter, and the decision is attributed
       * to the deciding member by handle rather than coarsened to "reviewer".
       */
      reject: (slug: string, id: string, reason: string) =>
        request<ReviewDecision>(
          "POST",
          `/v1/organizations/${encodeURIComponent(slug)}/opportunities/${encodeURIComponent(id)}/reject`,
          { body: { reason } },
        ),
      /**
       * The organization's own directory entry. Owner or admin, session only.
       *
       * `verified` is deliberately absent from the patch contract: an organization verifying itself
       * would make the flag meaningless. Every member below is optional — send only what changed.
       */
      update: (slug: string, patch: OrganizationPatch) =>
        request<OrganizationSummary>("PATCH", `/v1/organizations/${encodeURIComponent(slug)}`, {
          body: patch,
        }),
      /** The organization's own invites. Owner or admin; only an owner may invite or revoke an owner. */
      invites: (slug: string) =>
        request<MembershipInviteList>(
          "GET",
          `/v1/organizations/${encodeURIComponent(slug)}/invites`,
        ),
      invite: (slug: string, body: { email: string; role: OrgRole }) =>
        request<MembershipInvite>("POST", `/v1/organizations/${encodeURIComponent(slug)}/invites`, {
          body,
        }),
      revokeInvite: (slug: string, inviteId: number) =>
        request<MembershipInvite>(
          "DELETE",
          `/v1/organizations/${encodeURIComponent(slug)}/invites/${inviteId}`,
        ),
    },

    // ── administration (T4) ─────────────────────────────────────────────────────
    admin: {
      assignSubmitter: (id: string, body: { accountId: number; reason: string }) =>
        request<Opportunity>(
          "POST",
          `/v1/admin/opportunities/${encodeURIComponent(id)}/submitter`,
          { body },
        ),
      setRole: (accountId: number, role: "submitter" | "reviewer" | "admin") =>
        request<AccountSummary>("POST", `/v1/admin/accounts/${accountId}/role`, { body: { role } }),
      setDirectCreate: (accountId: number, directCreate: boolean) =>
        request<AccountSummary>("POST", `/v1/admin/accounts/${accountId}/direct-create`, {
          body: { directCreate },
        }),
    },

    // ── public ──────────────────────────────────────────────────────────────────
    /**
     * The unauthenticated browse surface: the published directory, as a visitor with no account
     * reads it.
     *
     * Deliberately NOT folded into `opportunities` above, which is the publisher's write and
     * sub-resource group. These two routes are the ones a visitor hits, and they are the ones the
     * API counts: `GET /v1/opportunities` records a list view for every row it serves, and
     * `GET /v1/opportunities/{id}` records the detail view. A browse page that read an entry through
     * any other route would leave a publisher's `detailViews` at zero while people were reading it.
     *
     * Both 404 anything that is not `approved AND is_listed`, which is why the workbench keeps its
     * own owner and reviewer routes: a pending entry is invisible here by design.
     */
    directory: {
      list: (query?: DirectoryQuery) =>
        request<PaginatedOpportunities>("GET", "/v1/opportunities", { query }),
      /**
       * The full Standard object, and the read the API counts as a detail view.
       *
       * `{ count: false }` is for a read that is NOT somebody reading the listing — the leaving page,
       * whose reader was already counted by the link-out redirect that sent them there. It adds
       * `?count=false`, which the API serves identically and does not record. A query parameter
       * rather than a header: the API's CORS policy allows `Content-Type` and `Authorization` only,
       * and anything else would cost a preflight.
       */
      find: (id: string, options?: { count?: boolean }) =>
        request<Opportunity>("GET", `/v1/opportunities/${encodeURIComponent(id)}`, {
          query: options?.count === false ? { count: false } : undefined,
        }),
    },

    publishers: {
      /** Takes no parameters: the verified set is small and the route returns all of it. */
      list: () => request<PublisherList>("GET", "/v1/publishers"),
    },

    /**
     * Liveness, and what the sign-in screen may honestly offer.
     *
     * Unauthenticated. It REJECTS with a 503 when the database is down — the body still carries
     * `auth`, but a caller that only wants the sign-in methods should treat a rejection as "the API
     * did not say" rather than as "no Google", because those lead to different screens.
     */
    health: () => request<Health>("GET", "/v1/health"),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

/**
 * One entry in full, from whichever route this session is entitled to read it through.
 *
 * There are two, and neither one alone serves this page. `/v1/me/opportunities/{id}` is scoped to
 * entries the caller submitted or publishes — right for an owner, and a 404 for a reviewer, who is
 * sent here from the review queue, a claim or a duplicate pair, all of which are by definition
 * somebody else's entry. `/v1/review/opportunities/{id}` is entitled by role and is a 403 for
 * everybody else.
 *
 * OWNER FIRST, and the fallback is narrow on purpose: only a 404, and only for a session that
 * reports `canReview`. A reviewer looking at their OWN entry still reads it as its owner, so the
 * ordinary case does not depend on the role at all — and a 401 or a transport failure is passed
 * straight through rather than being retried against a route that will answer the same way.
 */
export async function loadOpportunity(
  api: ApiClient,
  id: string,
  canReview: boolean,
): Promise<Opportunity> {
  try {
    return await api.me.opportunity(id);
  } catch (error) {
    if (!canReview || !(error instanceof ApiError) || !error.isNotFound) throw error;
    return api.review.opportunity(id);
  }
}

/**
 * The editorial row beside `loadOpportunity`'s full Standard document.
 *
 * The owner list is queried first with the exact id. An empty page is its scoped equivalent of a
 * 404, so a reviewer then tries the role-entitled list; every real request failure is passed through
 * unchanged. This keeps merge state available to detail/edit pages without teaching public reads
 * about editorial columns.
 */
export async function loadManagedOpportunity(
  api: ApiClient,
  id: string,
  canReview: boolean,
): Promise<ManagedOpportunity> {
  const owned = await api.me.opportunities({ id, limit: 1 });
  const mine = owned.items.find((item) => item.id === id);
  if (mine) return mine;

  if (canReview) {
    const review = await api.review.opportunities({ id, limit: 1 });
    const item = review.items.find((candidate) => candidate.id === id);
    if (item) return item;
  }

  throw new ApiError(404, "not_found", `No managed opportunity ${JSON.stringify(id)} was found.`);
}

export interface SitemapOpportunity {
  id: string;
  updatedAt?: string;
}

/**
 * Every listed opportunity, paginated, for `sitemap.ts` and nothing else. A crawl is the one read
 * here that must NOT be live, and this client carries no cache — so revalidation is a `fetch`
 * option injected at the call site. No status filter: a closed entry's page is still a page.
 */
export async function listSitemapOpportunities(options: {
  baseUrl: string;
  maxUrls: number;
  revalidateSeconds: number;
  fetchImpl?: typeof fetch;
}): Promise<SitemapOpportunity[]> {
  /** The list route's declared maximum; asking for more is a 400, not a bigger page. */
  const pageSize = 100;
  const maxPages = Math.max(1, Math.ceil(options.maxUrls / pageSize));
  const underlying = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const api = createApiClient({
    baseUrl: options.baseUrl,
    fetchImpl: (input, init) =>
      underlying(input, { ...init, next: { revalidate: options.revalidateSeconds } }),
  });

  const found: SitemapOpportunity[] = [];
  for (let page = 1; page <= maxPages && found.length < options.maxUrls; page += 1) {
    const result = await api.directory.list({ page, limit: pageSize });
    const items = result?.items;
    if (!Array.isArray(items)) {
      throw new ApiError(0, "invalid_response", "The opportunity list carried no items array.");
    }
    for (const item of items) {
      if (typeof item?.id !== "string" || item.id === "") continue;
      found.push(item.updatedAt ? { id: item.id, updatedAt: item.updatedAt } : { id: item.id });
      if (found.length >= options.maxUrls) break;
    }
    if (items.length < pageSize) break;
  }
  return found;
}
