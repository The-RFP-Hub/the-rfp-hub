/**
 * THE PUBLIC HALF, PROVEN RATHER THAN EYEBALLED.
 *
 * These two surfaces are the ones a visitor with no account reaches, so three things about them
 * have to be true and none of them is visible in an API test:
 *
 *   1. They read the PUBLIC routes. `GET /v1/opportunities/{id}` is where the API counts a detail
 *      view and `/v1/r/{id}/apply` is where it counts an apply click, so a page that fetched or
 *      linked anywhere else would leave a publisher's numbers at zero while people read and applied.
 *      Both are asserted against the client's recorded calls and the rendered `href`.
 *   2. They render the fields the payload actually carries — a Standard opportunity, whose deadlines
 *      are an array and whose money is an envelope, not a pair of scalars.
 *   3. They render publisher-supplied strings as TEXT. This is the surface an anonymous visitor
 *      reaches without having decided to trust anyone, so the fixture titles below carry markup and
 *      the assertions insist it stays inert.
 *
 * The API client is injected through the same context the application uses, so the components fetch,
 * await and render exactly as they do in a browser. No network, no auth SDK, no database.
 */
import { DirectoryList } from "@/components/DirectoryList";
import { PublicOpportunity } from "@/components/PublicOpportunity";
import { type ApiClient, ApiError } from "@/lib/api";
import { ApiClientProvider } from "@/lib/api-context";
import type { AuditTrail, Me, Opportunity, PaginatedOpportunities } from "@/lib/types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * THE ADDRESS BAR, STUBBED, because it is now where the directory's filter state lives.
 *
 * `navigation.params` is what `useSearchParams()` answers — set it to render the directory as a
 * reader arriving on that URL would see it — and `navigation.push` records what a control asked
 * the browser to navigate to. Together they are the whole contract: what the URL says is what is
 * shown, and what a control does is change the URL.
 */
const { navigation, authSession } = vi.hoisted(() => ({
  navigation: { params: new URLSearchParams(), push: vi.fn(), replace: vi.fn() },
  authSession: {
    data: null as { user: { id: string } } | null,
    isPending: false,
    error: null as { status?: number; message?: string } | null,
  },
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    useSession: () => authSession,
    signOut: vi.fn(),
    getSession: vi.fn(),
  },
  clearSessionToken: vi.fn(),
  refreshSession: vi.fn(),
  readSessionToken: () => null,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: navigation.push,
    replace: navigation.replace,
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => navigation.params,
  usePathname: () => "/",
}));

const BASE_URL = "https://api.example.com";

/** A title nobody would type by accident, and exactly what an injection attempt looks like. */
const HOSTILE_TITLE = '<img src=x onerror="alert(1)">Retro Funding Round Four';

const page: PaginatedOpportunities = {
  items: [
    {
      specVersion: "1.0.0",
      id: "acme:round-4",
      fundingType: "grant",
      title: HOSTILE_TITLE,
      description: "Grants for public-goods infrastructure.",
      summary: "One round, quarterly.",
      status: "open",
      operatingOrganizations: [{ name: "Acme Foundation", slug: "acme" }],
      source: { publisher: "acme", submittedBy: "acme", verifiedAgainstSource: true },
      ecosystems: ["Optimism", "Base"],
      fundingInfo: { currency: "USD", minAward: 5000, maxAward: 50000 },
      deadlines: [
        { deadlineType: "fixed", date: "2099-09-30T23:59:00Z", label: "application" },
        { deadlineType: "fixed", date: "2099-12-01T00:00:00Z", label: "final report" },
      ],
    },
    {
      specVersion: "1.0.0",
      id: "beta:bounty-1",
      fundingType: "bounty",
      title: "Continuous Disclosure Program",
      description: "A standing program.",
      status: "open",
      operatingOrganizations: [{ name: "Beta Collective", slug: "beta" }],
      source: {},
      deadlines: [{ deadlineType: "rolling" }],
    },
  ],
  page: 1,
  limit: 20,
  total: 2,
  totalPages: 1,
};

const entry: Opportunity = {
  specVersion: "1.0.0",
  id: "acme:round-4",
  fundingType: "grant",
  title: HOSTILE_TITLE,
  description: "Grants for public-goods infrastructure, paid against milestones.",
  summary: "One round, quarterly.",
  status: "open",
  operatingOrganizations: [
    { name: "Acme Foundation", slug: "acme", website: "https://acme.example.com" },
  ],
  sponsoringOrganizations: [{ name: "Beta Collective", slug: "beta" }],
  source: {
    publisher: "acme",
    submittedBy: "acme",
    submittedAt: "2026-08-01T09:00:00Z",
    ingestedVia: "publisher_api",
    originalId: "R4",
    verifiedAgainstSource: true,
    verifiedAt: "2026-08-10T09:00:00Z",
    snapshotUrl: "https://archive.example.com/r4",
  },
  ecosystems: ["Optimism"],
  categories: ["infrastructure"],
  eligibility: "Teams shipping open-source infrastructure.",
  applicationUrl: "https://acme.example.com/apply",
  website: "https://acme.example.com",
  fundingInfo: { currency: "USD", minAward: 5000, maxAward: 50000, allocated: 120000 },
  milestones: [{ title: "Testnet launch", amount: 25000, criteria: "Deployed and documented." }],
  deadlines: [{ deadlineType: "fixed", date: "2099-09-30T23:59:00Z", label: "application" }],
  opensAt: "2026-08-01T00:00:00Z",
  postedAt: "2026-07-28T00:00:00Z",
  updatedAt: "2026-08-12T00:00:00Z",
  fundingDetails: { fundingType: "grant", milestoneBased: true },
};

const trail: AuditTrail = {
  entries: [
    {
      action: "replace",
      at: "2026-08-12T00:00:00Z",
      actorKind: "publisher",
      actor: "acme",
      changedFields: ["deadlines", "fundingInfo"],
    },
  ],
};

interface Stub {
  client: ApiClient;
  list: ReturnType<typeof vi.fn>;
  find: ReturnType<typeof vi.fn>;
  audit: ReturnType<typeof vi.fn>;
}

function stub(overrides?: {
  list?: () => Promise<PaginatedOpportunities>;
  find?: () => Promise<Opportunity>;
  audit?: () => Promise<AuditTrail>;
}): Stub {
  const list = vi.fn(overrides?.list ?? (async () => page));
  const find = vi.fn(overrides?.find ?? (async () => entry));
  const audit = vi.fn(overrides?.audit ?? (async () => trail));
  return {
    client: {
      baseUrl: BASE_URL,
      directory: { list, find },
      opportunities: { audit, claimStatus: async () => ({ canClaim: true }) },
    } as unknown as ApiClient,
    list,
    find,
    audit,
  };
}

const mount = (client: ApiClient, children: React.ReactNode) =>
  render(<ApiClientProvider value={client}>{children}</ApiClientProvider>);

describe("the public directory list", () => {
  beforeEach(() => {
    navigation.params = new URLSearchParams();
    navigation.push.mockClear();
  });

  it("says it is loading before it says anything else", () => {
    const { client } = stub({ list: () => new Promise(() => {}) });
    mount(client, <DirectoryList />);

    expect(screen.getByText(/Loading the directory/)).toBeTruthy();
  });

  it("reads the public list route, with only parameters that route declares", async () => {
    const { client, list } = stub();
    mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    // Two reads: the page being shown, and the open set behind the type pills' counts. Both carry
    // only declared parameters; the counts read is pinned separately below.
    expect(list).toHaveBeenCalledTimes(2);
    expect(list.mock.calls.map((call) => call[0])).toContainEqual({
      status: "open",
      page: 1,
      limit: 100,
    });
    expect(list.mock.calls.map((call) => call[0])).toContainEqual({
      q: undefined,
      fundingType: undefined,
      // THE DEFAULT NARROWS, and it goes on the wire as a real filter rather than being applied in
      // the browser. A public register of funding opens on what a reader can still apply to.
      status: "open",
      ecosystem: undefined,
      sort: "nextDeadlineAt",
      order: "asc",
      page: 1,
      limit: 20,
    });
  });

  it("renders the default filter IN THE CONTROL, not silently behind it", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    // A narrowing a reader cannot see is a narrowing they cannot undo — which is the whole
    // objection to a hidden default, and the reason this assertion exists next to the one above.
    const status = screen.getByLabelText("Status") as HTMLSelectElement;
    expect(status.value).toBe("open");
    expect(
      (screen.getByRole("checkbox", { name: "Include closed & upcoming" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it("pairs filter icons with text labels instead of replacing their accessible names", async () => {
    const { client } = stub();
    const { container } = mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    for (const [id, name] of [
      ["directory-q", "Search"],
      ["directory-ecosystem", "Ecosystem"],
      ["directory-type", "Funding type"],
      ["directory-status", "Status"],
      ["directory-order", "Order by"],
      ["directory-organization", "Organization"],
      ["directory-min-award", "Min award/budget"],
      ["directory-max-award", "Max award/budget"],
      ["directory-deadline-after", "Next fixed deadline after"],
      ["directory-deadline-before", "Next fixed deadline before"],
    ] as const) {
      expect(screen.getByLabelText(name).getAttribute("id")).toBe(id);
      expect(container.querySelector(`label[for="${id}"] svg[aria-hidden="true"]`)).toBeTruthy();
    }
  });

  it("renders the fields the thin list projection actually carries", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);

    // Title, and the publisher's own summary line under it — which is what replaced the raw id.
    expect(await screen.findByText(HOSTILE_TITLE)).toBeTruthy();
    expect(screen.getByText("One round, quarterly.")).toBeTruthy();

    // THE RAW ID IS GONE FROM THE ROW. It is a join key: widest thing in the cell, sitting in the
    // position a scanning eye reads second, and telling a reader nothing about whether to click.
    expect(screen.queryByText("acme:round-4")).toBeNull();

    // The operating organization — entry 0, the party that runs the intake.
    expect(screen.getByText("Acme Foundation")).toBeTruthy();

    // The list opens narrowed to open listings, so a Status column would say "Open" on every row;
    // it appears only once the reader widens the status filter (pinned in the closed-status test).
    expect(screen.queryAllByText("Open", { selector: ".badge" })).toHaveLength(0);

    // The next FIXED deadline, derived from the array, not the last entry in it.
    expect(screen.getByText("Sep 30, 2099")).toBeTruthy();
    // A rolling-only record says so rather than showing a blank.
    expect(screen.getByText("Rolling")).toBeTruthy();

    // The count line names the narrowing it is describing.
    expect(screen.getByText(/2 open opportunities/)).toBeTruthy();
    expect(screen.queryByText(/page 1 of 1/)).toBeNull();
  });

  it("adds the matching opportunity-type icon without replacing the written type", async () => {
    const { client } = stub();
    const { container } = mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    for (const type of ["Grant", "Bounty"]) {
      const chip = container.querySelector(`.type-chip[title="${type}"]`);
      expect(chip?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
      expect(chip?.textContent).toBe(type);
    }
  });

  it("carries status as a shape and a word, never as a colour", async () => {
    const closed: PaginatedOpportunities = {
      ...page,
      items: [{ ...page.items[0], status: "closed" } as (typeof page.items)[number]],
      total: 1,
    };
    const { client } = stub({ list: async () => closed });
    navigation.params = new URLSearchParams("status=any");
    const { container } = mount(client, <DirectoryList />);

    const badge = await screen.findByText("Closed", { selector: ".badge" });
    // The class is the whole carrier — the stylesheet turns it into a filled box, and a reader who
    // sees no colour at all reads the same word. No inline colour anywhere near it.
    expect(badge.className).toContain("badge-closed");
    expect(badge.getAttribute("style")).toBeNull();
    expect(container.querySelector("[class*='badge'][style]")).toBeNull();
  });

  it("links each row at the public detail page, id-encoded", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);

    const link = await screen.findByRole("link", { name: HOSTILE_TITLE });
    expect(link.getAttribute("href")).toBe("/opportunities/acme%3Around-4");
  });

  it("renders a publisher's markup as text, never as markup", async () => {
    const { client } = stub();
    const { container } = mount(client, <DirectoryList />);

    await screen.findByText(HOSTILE_TITLE);
    // No element was created from it, and the source shows why: the angle brackets are escaped, so
    // the browser parsed a string rather than a tag with an event handler on it.
    // The only images on the page are this origin's own: the organization mark and the share
    // card, both served from `/`. Nothing a publisher wrote becomes an element or a fetch.
    for (const img of container.querySelectorAll("img")) {
      expect(img.getAttribute("src")?.startsWith("/")).toBe(true);
    }
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).toContain("&lt;img src=x");
  });

  it("distinguishes an empty directory from an empty filter result", async () => {
    const empty: PaginatedOpportunities = {
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 1,
    };

    // Nothing at all, seen with every filter off: the honest answer is that nothing is published.
    navigation.params = new URLSearchParams("status=any");
    const { client } = stub({ list: async () => empty });
    const first = mount(client, <DirectoryList />);
    expect(await screen.findByText("Nothing published yet.")).toBeTruthy();
    first.unmount();

    // The same empty payload under the DEFAULT view is a different sentence, because the default
    // is itself a filter. Telling a reader who narrowed to open grants that nothing has ever been
    // published here would be a lie, and it would hide the one control that fixes it.
    navigation.params = new URLSearchParams();
    mount(client, <DirectoryList />);
    expect(await screen.findByText("Nothing matches those filters.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear the filters" })).toBeTruthy();
  });

  it("offers the reader a next step from an empty directory rather than a dead end", async () => {
    const empty: PaginatedOpportunities = {
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 1,
    };
    navigation.params = new URLSearchParams("status=any");
    const { client } = stub({ list: async () => empty });
    mount(client, <DirectoryList />);

    await screen.findByText("Nothing published yet.");
    const invitation = screen.getByRole("link", { name: "Do you run a program?" });
    expect(invitation.getAttribute("href")).toBe("/how-it-works");
  });

  it("explains an inverted range instead of the generic 'nothing matches'", async () => {
    const empty: PaginatedOpportunities = {
      items: [],
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 1,
    };
    navigation.params = new URLSearchParams("minAward=100&maxAward=1");
    const { client } = stub({ list: async () => empty });
    mount(client, <DirectoryList />);

    expect(await screen.findByText(/Your minimum award is above your maximum/)).toBeTruthy();
    expect(
      screen.queryByText(/Funding type and status match exactly/),
      "the generic explanation must give way to the specific one",
    ).toBeNull();
  });

  it("titles a past-the-end page for the page, not for the filters", async () => {
    const empty: PaginatedOpportunities = {
      items: [],
      page: 9,
      limit: 20,
      total: 2,
      totalPages: 1,
    };
    navigation.params = new URLSearchParams("q=zk&page=9");
    const { client } = stub({ list: async () => empty });
    const filtered = mount(client, <DirectoryList />);
    expect(await screen.findByText(/Page 9 is past the end/)).toBeTruthy();
    expect(screen.queryByText("Nothing matches those filters.")).toBeNull();
    filtered.unmount();

    // Unfiltered, the old title was "Nothing published yet." — equally wrong about page 9.
    navigation.params = new URLSearchParams("status=any&page=9");
    mount(client, <DirectoryList />);
    expect(await screen.findByText(/Page 9 is past the end/)).toBeTruthy();
    expect(screen.queryByText("Nothing published yet.")).toBeNull();
  });

  it("offers a way back from a page past the end that keeps the filters", async () => {
    const empty: PaginatedOpportunities = {
      items: [],
      page: 9,
      limit: 20,
      total: 2,
      totalPages: 1,
    };
    navigation.params = new URLSearchParams("q=zk&page=9");
    const { client } = stub({ list: async () => empty });
    mount(client, <DirectoryList />);

    expect(await screen.findByText(/Page 9 is past the end/)).toBeTruthy();
    // "Clear the filters" would also throw away the search that produced the result.
    const back = screen.getByRole("link", { name: "Back to page 1" });
    expect(back.getAttribute("href")).toBe("/directory?q=zk");
  });

  it("shows the API's own failure rather than an empty table", async () => {
    const { client } = stub({
      list: async () => {
        throw new ApiError(
          400,
          "validation_failed",
          "querystring must NOT have additional properties",
        );
      },
    });
    mount(client, <DirectoryList />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    // The message appears twice on purpose: up front, and inside the closed technical details.
    expect(screen.getAllByText(/must NOT have additional properties/).length).toBeGreaterThan(0);
    expect(screen.getByText(/validation_failed/)).toBeTruthy();
  });

  it("names the bad parameter on a 400 from a filter, rather than a generic failure", async () => {
    // Exactly what ajv's `instancePath` produces for a bad type on one of the new filters.
    const { client } = stub({
      list: async () => {
        throw new ApiError(400, "bad_request", "querystring/minAward must be number");
      },
    });
    mount(client, <DirectoryList />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText("These filters aren’t valid.")).toBeTruthy();
    expect(screen.getAllByText("querystring/minAward must be number").length).toBeGreaterThan(0);
    // A clear way out, not just a "try again" that would fail identically.
    expect(screen.getByRole("link", { name: "Clear the filters" })).toBeTruthy();
  });

  it("lists structured issues on a 400 that carries them", async () => {
    const { client } = stub({
      list: async () => {
        throw new ApiError(400, "validation_failed", "the querystring failed validation", {
          issues: [{ path: "/deadlineAfter", message: 'must match format "date-time"' }],
        });
      },
    });
    mount(client, <DirectoryList />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText("/deadlineAfter", { selector: "code" })).toBeTruthy();
    expect(screen.getByText(/must match format/)).toBeTruthy();
  });

  it("backs off rather than offering a retry when the API says too many requests", async () => {
    const { client } = stub({
      list: async () => {
        throw new ApiError(429, "rate_limited", "Too many requests.", undefined, 12);
      },
    });
    mount(client, <DirectoryList />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText(/Wait about 12 seconds/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("does NOT use the filter-specific 400 panel for a non-400 failure", async () => {
    const { client } = stub({
      list: async () => {
        throw new ApiError(500, "internal_error", "internal server error");
      },
    });
    mount(client, <DirectoryList />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.queryByText("These filters aren’t valid.")).toBeNull();
    expect(screen.getByText(/We couldn.t load the directory/)).toBeTruthy();
  });
});

/**
 * THE FILTERS ARE THE URL.
 *
 * Every assertion below covers a failure a reader actually hit: a typed search silently discarded
 * by touching a second control, a Back button that landed on an unfiltered first page, and a
 * filtered view that could not be shared or reloaded.
 */
describe("the directory's filters", () => {
  beforeEach(() => {
    navigation.params = new URLSearchParams();
    navigation.push.mockClear();
  });

  it("keeps optional filters collapsed until they are needed", async () => {
    const { client } = stub();
    const view = mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    const disclosure = screen.getByText("More filters").closest("details");
    expect(disclosure?.open).toBe(false);
    expect(screen.queryByRole("link", { name: "Clear filters" })).toBeNull();

    view.unmount();
    navigation.params = new URLSearchParams("ecosystem=Optimism&sort=postedAt%3Adesc");
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    const activeDisclosure = screen.getByText("More filters").closest("details");
    expect(activeDisclosure?.open).toBe(true);
    expect(screen.getByText("2 set")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe(
      "/directory",
    );
  });

  it("keeps related advanced controls in named groups with one explanation per range", async () => {
    navigation.params = new URLSearchParams("organization=acme");
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    const listingDetails = screen.getByRole("group", { name: "Listing details" });
    expect(within(listingDetails).getByLabelText("Ecosystem")).toBeTruthy();
    const organization = within(listingDetails).getByLabelText("Organization");
    expect(organization.getAttribute("aria-describedby")).toBe("directory-organization-hint");

    const awardRange = screen.getByRole("group", { name: "Award range" });
    expect(within(awardRange).getByLabelText("Min award/budget")).toBeTruthy();
    expect(within(awardRange).getByLabelText("Max award/budget")).toBeTruthy();
    expect(awardRange.getAttribute("aria-describedby")).toBe("directory-award-hint");
    expect(screen.getAllByText(/Both bounds compare a listing’s award amount/)).toHaveLength(1);

    const deadlineRange = screen.getByRole("group", { name: "Deadline range" });
    expect(within(deadlineRange).getByLabelText("Next fixed deadline after")).toBeTruthy();
    expect(within(deadlineRange).getByLabelText("Next fixed deadline before")).toBeTruthy();
    expect(deadlineRange.getAttribute("aria-describedby")).toBe("directory-deadline-hint");
    expect(
      screen.getAllByText(/Both bounds compare the earliest upcoming fixed deadline/),
    ).toHaveLength(1);
  });

  it("renders what the URL says, so a shared link and a reload both work", async () => {
    navigation.params = new URLSearchParams("q=zk&type=grant&status=closed&ecosystem=Optimism");
    const { client, list } = stub();
    mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    expect(list.mock.calls[0]?.[0]).toMatchObject({
      q: "zk",
      fundingType: "grant",
      status: "closed",
      ecosystem: "Optimism",
    });
    // And the controls agree with it, rather than showing a default over a filtered list.
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("zk");
    expect((screen.getByLabelText("Ecosystem") as HTMLInputElement).value).toBe("Optimism");
    expect((screen.getByLabelText("Funding type") as HTMLSelectElement).value).toBe("grant");
    expect(screen.getByLabelText("Funding type").closest(".field")?.className).toContain("is-set");
    expect(screen.getByRole("button", { name: "Search" }).className).not.toContain(
      "button-primary",
    );
  });

  it("CARRIES EVERY LIVE CONTROL ON EVERY APPLY — the silently-discarded-draft bug", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    // Type into both free-text boxes, then touch a SELECT — which applies immediately. The old
    // code sent the select's value with the previous selection and dropped both typed values,
    // leaving them on screen looking as though they had been used. Nothing said otherwise.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zk proofs" } });
    fireEvent.change(screen.getByLabelText("Ecosystem"), { target: { value: "Optimism" } });
    fireEvent.change(screen.getByLabelText("Funding type"), { target: { value: "grant" } });

    expect(navigation.push).toHaveBeenCalledTimes(1);
    const href = String(navigation.push.mock.calls[0]?.[0]);
    const applied = new URLSearchParams(href.slice(href.indexOf("?")));
    expect(applied.get("q")).toBe("zk proofs");
    expect(applied.get("ecosystem")).toBe("Optimism");
    expect(applied.get("type")).toBe("grant");
  });

  it("returns to page 1 when a filter changes, because page 4 is not page 4 of a new result", async () => {
    navigation.params = new URLSearchParams("page=4");
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "closed" } });

    const href = String(navigation.push.mock.calls[0]?.[0]);
    expect(href).not.toContain("page=");
    expect(href).toContain("status=closed");
  });

  it("submits the search form without losing the selects", async () => {
    navigation.params = new URLSearchParams("type=bounty");
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "retrieval" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    const href = String(navigation.push.mock.calls[0]?.[0]);
    expect(href).toContain("q=retrieval");
    expect(href).toContain("type=bounty");
  });

  it("exposes the newer filters — category, organization, award range and deadline range", async () => {
    navigation.params = new URLSearchParams(
      "category=infrastructure&organization=acme&minAward=5000&maxAward=50000&deadlineAfter=2026-09-01&deadlineBefore=2026-12-31",
    );
    const { client, list } = stub();
    mount(client, <DirectoryList />);

    await screen.findByText("Acme Foundation");
    expect(list.mock.calls[0]?.[0]).toMatchObject({
      category: "infrastructure",
      organization: "acme",
      minAward: 5000,
      maxAward: 50000,
      deadlineAfter: "2026-09-01T00:00:00.000Z",
      deadlineBefore: "2026-12-31T23:59:59.999Z",
    });
    expect(screen.getByRole("button", { name: "Category: infrastructure" })).toBeTruthy();
    expect((screen.getByLabelText("Organization") as HTMLInputElement).value).toBe("acme");
    expect((screen.getByLabelText("Min award/budget") as HTMLInputElement).value).toBe("5000");
    expect((screen.getByLabelText("Max award/budget") as HTMLInputElement).value).toBe("50000");
    expect((screen.getByLabelText("Next fixed deadline after") as HTMLInputElement).value).toBe(
      "2026-09-01",
    );
    expect((screen.getByLabelText("Next fixed deadline before") as HTMLInputElement).value).toBe(
      "2026-12-31",
    );
  });

  it("accepts a fractional award threshold on a touch keyboard's decimal mode", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    const min = screen.getByLabelText("Min award/budget") as HTMLInputElement;
    const max = screen.getByLabelText("Max award/budget") as HTMLInputElement;
    // `step="any"` lets the browser accept a non-integer; `inputMode` puts a decimal key on a phone.
    expect(min.step).toBe("any");
    expect(min.inputMode).toBe("decimal");
    expect(max.step).toBe("any");
    expect(max.inputMode).toBe("decimal");
  });

  it("shows a full-instant deadline as its day, not as a blank control", async () => {
    // A native date input renders blank for a full instant, making an ACTIVE filter look like none.
    navigation.params = new URLSearchParams("deadlineAfter=2026-09-01T15:30:00.000Z");
    const { client, list } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    expect((screen.getByLabelText("Next fixed deadline after") as HTMLInputElement).value).toBe(
      "2026-09-01",
    );
    // Nested inside the span `UntrustedText` renders, so the `<code>` wrapper is asserted apart.
    const retained = screen.getByText("2026-09-01T15:30:00.000Z");
    expect(retained).toBeTruthy();
    const code = retained.closest("code");
    expect(code, "the retained value must sit inside a <code> element").toBeTruthy();
    expect(code?.className).toContain("wrap-anywhere");
    expect(list.mock.calls[0]?.[0]).toMatchObject({ deadlineAfter: "2026-09-01T15:30:00.000Z" });
  });

  it("bounds and wraps an absurdly long retained URL value instead of letting it blow out the layout", async () => {
    // The component half of `truncateForDisplay`: what actually reaches the DOM, and the class
    // that lets whatever survives truncation wrap instead of forcing the page wider.
    const huge = `2026-09-01T15:30:00.000Z${"x".repeat(500)}`;
    navigation.params = new URLSearchParams({ deadlineAfter: huge });
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    const hint = screen.getByText(/Filtering on the exact value from the link/).closest("p");
    const code = hint?.querySelector("code");
    expect(code).toBeTruthy();
    expect(code?.textContent?.length ?? 0).toBeLessThan(huge.length);
    expect(code?.textContent).toContain("…");
    expect(code?.textContent?.startsWith("2026-09-01T15:30:00.000Z")).toBe(true);
    expect(code?.className).toContain("wrap-anywhere");
  });

  it("resubmits the exact retained instant, not the day the picker displays", async () => {
    navigation.params = new URLSearchParams("deadlineBefore=2026-09-02T09:15:00.000Z");
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    // Touch nothing about the deadline field; submit via a different control.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "grants" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    const href = String(navigation.push.mock.calls[0]?.[0]);
    const applied = new URLSearchParams(href.slice(href.indexOf("?")));
    expect(applied.get("deadlineBefore")).toBe("2026-09-02T09:15:00.000Z");
  });

  it("keeps an unparseable award visible and on the wire instead of dropping it in silence", async () => {
    // The control renders blank for this while the URL still advertises the filter; dropping it
    // left a reader looking at unfiltered results with nothing on screen saying why.
    navigation.params = new URLSearchParams("minAward=abc");
    const { client, list } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    expect((screen.getByLabelText("Min award/budget") as HTMLInputElement).value).toBe("");
    const retained = screen.getByText("abc");
    expect(retained.closest("code")?.className).toContain("wrap-anywhere");
    expect(list.mock.calls[0]?.[0]).toMatchObject({ minAward: "abc" });
  });

  it("tells the reader the organization filter matches either side of the listing", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    expect(screen.getByText(/Matches the operating OR the sponsoring organization/)).toBeTruthy();
  });

  it("carries the newer filters on submit, same as every other control", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    fireEvent.change(screen.getByLabelText("Organization"), { target: { value: "acme" } });
    fireEvent.change(screen.getByLabelText("Min award/budget"), { target: { value: "1000" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));

    const href = String(navigation.push.mock.calls[0]?.[0]);
    const applied = new URLSearchParams(href.slice(href.indexOf("?")));
    expect(applied.get("organization")).toBe("acme");
    expect(applied.get("minAward")).toBe("1000");
  });

  it("makes 'include closed and upcoming' a real address rather than a hidden toggle", async () => {
    const { client } = stub();
    mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");

    // A checkbox whose state is an address: ticking it pushes a URL that can be bookmarked and
    // sent to somebody, and the back button out of it works for free.
    fireEvent.click(screen.getByRole("checkbox", { name: "Include closed & upcoming" }));
    expect(navigation.push).toHaveBeenLastCalledWith("/directory?status=any");
  });

  it("follows the address bar when it changes underneath — the back button", async () => {
    const { client, list } = stub();
    const view = mount(client, <DirectoryList />);
    await screen.findByText("Acme Foundation");
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("open");

    // What a Back press looks like from this component's side: new search params, same tree.
    navigation.params = new URLSearchParams("status=closed&q=zk");
    view.rerender(
      <ApiClientProvider value={client}>
        <DirectoryList />
      </ApiClientProvider>,
    );

    await waitFor(() =>
      expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe("closed"),
    );
    expect((screen.getByLabelText("Search") as HTMLInputElement).value).toBe("zk");
    expect(list.mock.calls.map(([query]) => query)).toContainEqual(
      expect.objectContaining({ status: "closed", q: "zk" }),
    );
  });
});

describe("the category filter", () => {
  const tagged = (id: string, fundingType: string, categories: string[]) => ({
    ...page.items[1],
    id,
    fundingType,
    title: id,
    categories,
  });
  const withCategories = async () =>
    ({
      ...page,
      items: [
        tagged("a:1", "grant", ["PQ"]),
        tagged("b:1", "bounty", ["PQC", "Stablecoin"]),
        tagged("c:1", "bounty", ["Stablecoins"]),
      ],
      total: 3,
    }) as PaginatedOpportunities;

  const open = async () => {
    const toggle = await screen.findByRole("button", { name: /categor/i, expanded: false });
    fireEvent.click(toggle);
    return toggle;
  };
  const pushed = () => {
    const href = String(navigation.push.mock.calls.at(-1)?.[0]);
    return new URL(href, "https://example.com").searchParams;
  };

  beforeEach(() => {
    navigation.params = new URLSearchParams();
    navigation.push.mockClear();
  });

  it("offers what the listings carry, and applies several at once", async () => {
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    await open();

    const names = screen
      .getAllByRole("checkbox")
      .map((box) => box.closest("label")?.textContent)
      .filter((name) => !name?.includes("Include closed"));
    expect(names).toEqual(["Stablecoin2", "PQ1", "PQC1"]);

    fireEvent.click(screen.getByRole("checkbox", { name: /^PQ 1|^PQ1/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /^PQC/ }));
    expect(pushed().get("category")).toBe("PQ,PQC");
    expect(navigation.push.mock.calls.at(-1)?.[1]).toEqual({ scroll: false });
  });

  it("sends every spelling behind one option", async () => {
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    await open();
    fireEvent.click(screen.getByRole("checkbox", { name: /Stablecoin/ }));
    expect(pushed().get("category")).toBe("Stablecoin,Stablecoins");
  });

  it("narrows the options as the reader types, without submitting the search", async () => {
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    await open();
    const find = screen.getByLabelText("Find a category");
    fireEvent.change(find, { target: { value: "pq" } });
    expect(screen.queryByRole("checkbox", { name: /Stablecoin/ })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /^PQC/ })).toBeTruthy();
    expect(fireEvent.keyDown(find, { key: "Enter" })).toBe(false);
  });

  it("keeps a selected category no listing carries, so it can be turned off", async () => {
    navigation.params = new URLSearchParams("category=Post-Quantum");
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    await open();
    fireEvent.click(screen.getByRole("checkbox", { name: /Post-Quantum/ }));
    expect(pushed().has("category")).toBe(false);
  });

  it("a new search replaces the categories and keeps the funding type", async () => {
    navigation.params = new URLSearchParams("category=PQ&type=bounty");
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "zk" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(pushed().get("q")).toBe("zk");
    expect(pushed().get("type")).toBe("bounty");
    expect(pushed().has("category")).toBe(false);
  });

  it("submitting another field leaves the categories alone", async () => {
    navigation.params = new URLSearchParams("q=zk&category=PQ");
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    fireEvent.change(screen.getByLabelText("Ecosystem"), { target: { value: "Base" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(pushed().get("category")).toBe("PQ");
  });

  it("recounts the type pills for the categories, and drops the counts under a search", async () => {
    navigation.params = new URLSearchParams("category=PQC");
    const view = mount(stub({ list: withCategories }).client, <DirectoryList />);
    expect(await screen.findByRole("button", { name: /^All ?1$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Grants ?0$/ })).toBeTruthy();
    view.unmount();

    navigation.params = new URLSearchParams("q=zk");
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    expect(screen.getByRole("button", { name: "Grants" })).toBeTruthy();
  });

  it("closes on Escape and hands focus back", async () => {
    mount(stub({ list: withCategories }).client, <DirectoryList />);
    await screen.findByText("a:1");
    const toggle = await open();
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(toggle);
  });
});

describe("the public opportunity page", () => {
  beforeEach(() => {
    authSession.data = null;
    authSession.isPending = false;
    authSession.error = null;
    navigation.params = new URLSearchParams();
    navigation.replace.mockClear();
    document.title = "acme:round-4 | RFPSear.ch";
  });

  it("canonicalizes a merged public id and preserves return-navigation query parameters", async () => {
    navigation.params = new URLSearchParams("back=%2Freview%3Fpage%3D2");
    const mergedInto = { id: "acme:round 5", title: "Round Five" };
    const { client } = stub({
      find: async () => {
        throw new ApiError(404, "opportunity_merged", "Request failed with status 404.", {
          mergedInto,
        });
      },
    });

    mount(client, <PublicOpportunity id="acme:round-4" />);

    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        "/opportunities/acme%3Around%205?back=%2Freview%3Fpage%3D2&mergedRedirect=1",
      ),
    );
  });

  it("shows a dismissible one-shot notice on the merge survivor", async () => {
    navigation.params = new URLSearchParams("back=%2Freview%3Fpage%3D2&mergedRedirect=1");
    const { client } = stub();
    const view = mount(client, <PublicOpportunity id="acme:round-4" />);

    const notice = await screen.findByText(
      "You were redirected here: the listing you followed was merged into this one.",
    );
    expect(notice.closest("output")).toBeTruthy();
    await waitFor(() =>
      expect(navigation.replace).toHaveBeenCalledWith(
        "/opportunities/acme%3Around-4?back=%2Freview%3Fpage%3D2",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/You were redirected here/)).toBeNull();

    view.unmount();
    navigation.params = new URLSearchParams("back=%2Freview%3Fpage%3D2");
    mount(stub().client, <PublicOpportunity id="acme:round-4" />);
    await screen.findByRole("heading", { name: HOSTILE_TITLE });
    expect(screen.queryByText(/You were redirected here/)).toBeNull();
  });

  it("says it is loading before it says anything else", () => {
    const { client } = stub({ find: () => new Promise(() => {}) });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(screen.getByText(/Loading this opportunity/)).toBeTruthy();
  });

  it("reads the public detail route — the one the API counts as a detail view", async () => {
    const { client, find } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    await screen.findByText(HOSTILE_TITLE);
    // The counted read, exactly: no `{ count: false }` — that opt-out is the leaving page's alone.
    expect(find.mock.calls).toEqual([["acme:round-4"]]);
    await waitFor(() => expect(document.title).toBe(`${HOSTILE_TITLE} | RFPSear.ch`));
  });

  it("renders the record's public fields", async () => {
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByRole("heading", { name: HOSTILE_TITLE })).toBeTruthy();
    // The identity line keeps applicant-facing facts only. The join key remains available inside
    // the developer disclosure rather than competing with status and operator here.
    expect(screen.getByText("Open", { selector: ".badge" }).className).toContain("badge-open");
    const listingId = screen.getByText("acme:round-4", { selector: "code" });
    expect(listingId.closest("details")?.textContent).toContain(
      "Machine-readable details (for developers)",
    );
    expect(screen.getByText(/Grants for public-goods infrastructure/)).toBeTruthy();
    expect(screen.getByText("Teams shipping open-source infrastructure.")).toBeTruthy();

    // The derived "next deadline" AND the full dates table behind it — two renderings of the
    // same instant, which is why this is an all-query rather than a single one.
    expect(screen.getAllByText("30 Sep 2099, 23:59 UTC")).toHaveLength(2);
    expect(screen.getByText("application")).toBeTruthy();

    // Money: the per-award range and the committed-to-date figure, in the record's own currency.
    expect(screen.getByText("5,000–50,000 USD per award")).toBeTruthy();
    expect(screen.getByText("120,000 USD")).toBeTruthy();

    // Operating and sponsoring organizations, kept apart. The operator is named three times — in
    // the breadcrumb, the identity line and under "Runs this opportunity" — and the sponsor only
    // in its own column.
    expect(screen.getAllByText("Acme Foundation")).toHaveLength(3);
    expect(screen.getByText("Beta Collective")).toBeTruthy();

    // The milestone sequence, denominated in the document-wide currency.
    expect(screen.getByText("Testnet launch")).toBeTruthy();
    expect(screen.getByText("25,000 USD")).toBeTruthy();
  });

  it("keeps the public content visible while signed out and offers the claim control", async () => {
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByRole("heading", { name: HOSTILE_TITLE })).toBeTruthy();
    const claim = await screen.findByText("This is my program — claim it");
    expect(claim).toBeTruthy();
    fireEvent.click(claim);
    expect(screen.getByRole("button", { name: "Sign in to claim" })).toBeTruthy();
  });

  it("keeps the public content visible while the session is being restored", async () => {
    authSession.isPending = true;
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByRole("heading", { name: HOSTILE_TITLE })).toBeTruthy();
    expect(screen.queryByText("This is my program — claim it")).toBeNull();
    expect(screen.getByText("Checking your program access…")).toBeTruthy();
  });

  it("claims the canonical id returned by the public detail read, not an aliased route id", async () => {
    authSession.data = { user: { id: "user_7" } };
    const me: Me = {
      accountId: 7,
      handle: "acme-programs",
      displayName: null,
      email: "programs@acme.example.org",
      role: "submitter",
      directCreate: false,
      credentialKind: "session",
      scopes: [],
      memberships: [{ slug: "acme", name: "Acme Foundation", role: "publisher", verified: true }],
      canManageKeys: true,
      canReview: false,
      canAdmin: false,
      createdAt: "2026-08-01T00:00:00Z",
    };
    const claim = vi.fn(async () => ({
      outcome: "granted" as const,
      claimId: 19,
      opportunityId: entry.id,
      organizationSlug: "acme",
      message: "Future writes will publish under acme.",
    }));
    const { client: publicClient } = stub();
    const client = {
      ...publicClient,
      me: {
        get: vi.fn(async () => me),
        opportunityAccess: vi.fn(async () => ({
          canEdit: false,
          canViewManagement: false,
          canAssumeSubmission: false,
          canAssignSubmission: false,
          canClaim: true,
        })),
      },
      opportunities: { ...publicClient.opportunities, claim },
    } as unknown as ApiClient;

    mount(client, <PublicOpportunity id="legacy:round-4" />);

    fireEvent.click(await screen.findByText("This is my program — claim it"));
    fireEvent.click(await screen.findByRole("button", { name: "File the claim" }));
    await waitFor(() =>
      expect(claim).toHaveBeenCalledWith("acme:round-4", {
        organizationSlug: "acme",
        note: null,
      }),
    );
  });

  it("shows the provenance the public payload exposes, including the source check", async () => {
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    await screen.findByText(HOSTILE_TITLE);
    // The verdict is a low-bar anti-spam signal and the badge's own title text says so.
    const badge = screen.getByText("link looks right");
    expect(badge.getAttribute("title")).toMatch(/not a fact-check/);
    expect(screen.getByText(/last checked 10 Aug 2026, 09:00 UTC/)).toBeTruthy();
    expect(screen.getByText("Submitted with an API key")).toBeTruthy();
    const machineDetails = screen
      .getByText("Machine-readable details (for developers)")
      .closest("details");
    expect(machineDetails?.open).toBe(false);
    expect(machineDetails?.textContent).toContain('"ingestedVia": "publisher_api"');
    expect(screen.getByText("R4")).toBeTruthy();
    expect(screen.getByText("1.0.0")).toBeTruthy();
    expect(screen.getByText("Publisher")).toBeTruthy();
    expect(screen.getByText("Namespace")).toBeTruthy();
    const provenance = screen
      .getByRole("heading", { name: "Where this listing came from" })
      .closest("section");
    expect(within(provenance as HTMLElement).getByText("acme", { selector: "code" })).toBeTruthy();
    expect(provenance?.textContent).toContain("Conforms to RFP Hub Standard 1.0.0.");
    expect(provenance?.textContent).not.toContain("1.0.0 .");
  });

  it("separates publisher attribution from the id namespace for an imported listing", async () => {
    const imported: Opportunity = {
      ...entry,
      id: "curated:ethonline-2026",
      source: { ...entry.source, publisher: undefined },
    };
    const { client } = stub({ find: async () => imported });
    mount(client, <PublicOpportunity id={imported.id} />);

    expect(await screen.findByText("Not claimed by a publisher")).toBeTruthy();
    const namespace = screen.getByText("Namespace").closest("div") as HTMLElement;
    expect(within(namespace).getByText("curated", { selector: "code" })).toBeTruthy();
  });

  it("sends the apply action through the API's counted redirect, in a new tab", async () => {
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    // NAMED FOR WHERE IT GOES. The action this page exists for is leaving it, and the label says
    // which host the reader lands on before they click rather than after — the href is the API's
    // counted hop, so hovering it would only ever show the API.
    const apply = await screen.findByRole("link", { name: "Apply on acme.example.com" });
    expect(apply.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/apply`);
    expect(apply.getAttribute("target")).toBe("_blank");
    expect(apply.getAttribute("rel")).toBe("noopener noreferrer");
    expect(apply.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    // It is the one filled control on the page, which is how "this one does the thing" is said
    // without a colour.
    expect(apply.className).toContain("button-primary");
    // The footnote keeps saying the application happens elsewhere, without claiming the host is
    // the program's own.
    expect(screen.getByText("You apply with the program itself, not on RFPSear.ch.")).toBeTruthy();
    expect(screen.queryByText(/Acme Foundation’s site/)).toBeNull();

    const source = screen.getByRole("link", { name: "Program site acme.example.com" });
    expect(source.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/source`);
  });

  it("names a shared form platform as itself, not as the operator's site", async () => {
    // Most application links are Typeform, Airtable, Tally or a Google Form; the button says so
    // rather than vouching that the operator owns the page.
    const { client } = stub({
      find: async () => ({
        ...entry,
        applicationUrl: "https://www.typeform.com/to/AbC123",
        website: "https://www.acme.example.com/grants",
      }),
    });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    const apply = await screen.findByRole("link", { name: "Apply on www.typeform.com" });
    expect(apply.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/apply`);
    // The whole host, `www.` included: trimming it can turn one registrable name into another.
    expect(screen.getByRole("link", { name: "Program site www.acme.example.com" })).toBeTruthy();
  });

  it("names the host the browser will reach, not the one a URL's text leads with", async () => {
    const { client } = stub({
      find: async () => ({ ...entry, applicationUrl: "https://airtable.com@evil.example/form" }),
    });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByRole("link", { name: "Apply on evil.example" })).toBeTruthy();
  });

  it.each([
    ["has no web host", "mailto:grants@acme.example.com"],
    ["does not parse", "not a url at all"],
  ])(
    "falls back to the wording it used before when the stored URL %s",
    async (_, applicationUrl) => {
      const { client } = stub({ find: async () => ({ ...entry, applicationUrl }) });
      mount(client, <PublicOpportunity id="acme:round-4" />);

      const apply = await screen.findByRole("link", { name: "Apply on Acme Foundation’s site" });
      // Still the counted hop: the API decides what to do with a value it would not redirect to.
      expect(apply.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/apply`);
    },
  );

  it("falls back to the program's site when the operator's name is too long to fit", async () => {
    const { client } = stub({
      find: async () => ({
        ...entry,
        applicationUrl: "not a url at all",
        operatingOrganizations: [
          { name: "The Extremely Long Named Foundation", slug: "long" },
        ] as Opportunity["operatingOrganizations"],
      }),
    });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByRole("link", { name: "Apply on the program’s site" })).toBeTruthy();
  });

  it("leaves the program-site link unnamed by host when the stored website has none", async () => {
    const { client } = stub({ find: async () => ({ ...entry, website: "acme.example.com" }) });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    const source = await screen.findByRole("link", { name: "Program site" });
    expect(source.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/source`);
  });

  it("does not dead-end a listing that states no application link", async () => {
    // Roughly one published listing in eight carries no `applicationUrl`. The page used to say so
    // and stop, leaving the reader holding a description and nowhere to go; it now says the same
    // true thing and hands over the program's own site.
    const { title, ...rest } = entry;
    const noApply: Opportunity = { ...rest, title, applicationUrl: null };
    const { client } = stub({ find: async () => noApply });
    mount(client, <PublicOpportunity id="acme:round-4" />);

    expect(await screen.findByText("This listing states no application link.")).toBeTruthy();
    const fallback = screen.getByRole("link", {
      name: "Open the program site on acme.example.com",
    });
    expect(fallback.getAttribute("href")).toBe(`${BASE_URL}/v1/r/acme%3Around-4/source`);
    expect(fallback.className).toContain("button-primary");
  });

  it("names the raw JSON block for the audience that wants it", async () => {
    const { client } = stub();
    mount(client, <PublicOpportunity id="acme:round-4" />);

    // "Type-specific details (grant)" read like a section of the listing a reader was skipping by
    // mistake. This is a page written for applicants; the one block that is not for them says so.
    expect(await screen.findByText("Machine-readable details (for developers)")).toBeTruthy();
  });

  it("renders a publisher's markup as text, never as markup", async () => {
    const { client } = stub();
    const { container } = mount(client, <PublicOpportunity id="acme:round-4" />);

    await screen.findByText(HOSTILE_TITLE);
    // The only images on the page are this origin's own: the organization mark and the share
    // card, both served from `/`. Nothing a publisher wrote becomes an element or a fetch.
    for (const img of container.querySelectorAll("img")) {
      expect(img.getAttribute("src")?.startsWith("/")).toBe(true);
    }
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).toContain("&lt;img src=x");
  });

  it("surfaces the public, redacted change history", async () => {
    const { client, audit } = stub();
    mount(client, <PublicOpportunity id="legacy:round-4" />);

    await screen.findByText("Replace");
    // The route can be an alias. Subresources belong to the canonical id returned by the public
    // detail read, which is also the id shown on the page.
    expect(audit).toHaveBeenCalledWith("acme:round-4");
    expect(screen.getByText("Deadlines / Funding")).toBeTruthy();
    const technical = screen.getByText("Technical record").closest("details");
    expect(technical?.open).toBe(false);
    expect(technical?.textContent).toContain('"action": "replace"');
    expect(technical?.textContent).toContain('"changedFields"');
  });

  it("reports a 404 as the API's own answer rather than an empty page", async () => {
    const { client } = stub({
      find: async () => {
        throw new ApiError(404, "not_found", "opportunity 'acme:nope' not found");
      },
    });
    mount(client, <PublicOpportunity id="acme:nope" />);

    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(screen.getByText(/We couldn’t find this opportunity/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Search the directory" })).toBeTruthy();
    const details = screen.getByText("Technical details").closest("details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(within(details).getByText("404")).toBeTruthy();
    expect(within(details).getByText("not_found")).toBeTruthy();
  });
});
