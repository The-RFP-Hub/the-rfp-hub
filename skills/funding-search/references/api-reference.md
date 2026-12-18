# API reference

Authoritative source: `packages/api/src/modules/routes/opportunities/types.ts` (`listQuerySchema`)
in [the-rfp-hub](https://github.com/The-RFP-Hub/the-rfp-hub) repository, and the live OpenAPI
document at `{RFPHUB_API_BASE}/v1/docs/json`. This file is a convenience summary — if it ever
disagrees with those two, they win.

Base URL: `https://api.rfpsear.ch` (override with `RFPHUB_API_BASE`). Both endpoints below are
public and anonymous: no `Authorization` header, no key.

## Contents

- [`GET /v1/opportunities`](#get-v1opportunities) — the parameter table (every flag maps 1:1)
  - [`fundingType` values](#fundingtype-values) · [`status` values](#status-values) ·
    [About `nextDeadlineAt`](#about-nextdeadlineat) · [Response shape](#response-shape)
- [`GET /v1/opportunities/{id}`](#get-v1opportunitiesid) — one record, and the merged-id 404
- [Link-outs](#link-outs) — `/v1/r/{id}/apply` and `/source`
- [Registries (open vocabularies)](#registries-open-vocabularies)
- [Exit codes](#exit-codes) — what each non-zero exit means
- [Examples](#examples)

## `GET /v1/opportunities`

Filtered, sorted, paginated list. The schema is **closed**
(`additionalProperties: false`): a parameter name not in the table below is rejected with `400`,
never silently ignored.

| Param | Type | Notes |
|---|---|---|
| `q` | string | Free-text search over title, summary, description, and categories. **This skill's scripts reject anything over 200 characters**, which is about where the API truncates it functionally |
| `fundingType` | list | See "fundingType values" below. Comma-separate to OR values together. The API also accepts a repeated param, but **this skill's scripts reject a repeated flag** — pass `--fundingType grant,bounty` |
| `status` | list | See "status values" below. Same comma-separate rule |
| `ecosystem` | list | Open vocabulary, e.g. `Optimism`, `Base`, `Ethereum` — no fixed enum |
| `category` | list | Open vocabulary, e.g. `DeFi`, `Public Goods` — no fixed enum. **Filter only**: the projection does not return a record's categories |
| `organization` | string | An organization **slug**. Matches ANY entry in `operatingOrganizations` OR `sponsoringOrganizations`, not only the primary one |
| `minAward` | number | Major units (e.g. `50000` for $50,000) |
| `maxAward` | number | Major units |
| `deadlineAfter` | RFC 3339 instant | Filters on the derived `nextDeadlineAt` — see "About `nextDeadlineAt`" below |
| `deadlineBefore` | RFC 3339 instant | Same derivation |
| `sort` | enum | `nextDeadlineAt` (default) \| `opensAt` \| `postedAt` \| `updatedAt` \| `createdAt` |
| `order` | enum | `asc` (default) \| `desc` |
| `page` | integer ≥ 1 | Default `1` on the API. **This skill's scripts reject a non-integer value** (e.g. `2.5`) as a usage error rather than rounding it |
| `limit` | integer, 1–100 | Default `20` on the API. **This skill's scripts cap it at 25** regardless of what's requested, and reject a non-integer value the same way as `page` |

### `fundingType` values
`grant`, `hackathon`, `bounty`, `accelerator`, `vc_fund`, `rfp` — a closed enum on the Standard
schema (`packages/standard/schemas/v1.0.1/opportunity.schema.json`).

### `status` values
`upcoming` (announced, not yet accepting applications — there is no separate "draft" state),
`open`, `closed`, `archived`. Editorial review state (pending/rejected) is server-side metadata and
is never one of these values — every status here describes something publicly listed.

**The raw API applies no default** — omitting `status` returns every status. **This skill's
`search.mjs` does apply one**: it sends `status=open` unless the caller passes `--status`
explicitly. Pass `--status upcoming,open,closed,archived` (or any subset) to see anything else.

### About `nextDeadlineAt`
`nextDeadlineAt` is **not a field in the response body** — it's a derived sort/filter key, computed
from each record's `deadlines[]` array as "the earliest `fixed` deadline still in the future".
A record with only `rolling` deadlines, only past `fixed` deadlines, or no `deadlines` at all has a
`null` `nextDeadlineAt`: it sorts **last** and is **excluded** by `deadlineAfter`/`deadlineBefore`.
This skill's scripts recompute the same value client-side from the `deadlines[]` the response does
carry, for display (see `scripts/lib.mjs`'s `nextDeadlineAt()`).

### Response shape

```json
{
  "items": [ { "...": "an OpportunitySummary — a Standard document minus fundingDetails" } ],
  "page": 1,
  "limit": 20,
  "total": 0,
  "totalPages": 1
}
```

`totalPages` is **always ≥ 1**, even when `total` is `0` — an empty result is page 1 of 1, not page
1 of 0. Test emptiness with `total === 0`, never `totalPages === 0`.

Every item is a full RFP Hub Standard opportunity **minus `fundingDetails`** — which means it still
carries every free-text field the Standard defines (`description`, `summary`, `eligibility`,
`prerequisites`, `additionalReferences`, `serviceAgreement`, plus prose inside embedded
organizations). This skill's projection (§2 of SKILL.md) is what removes them before they reach an
agent — the API itself does not.

## `GET /v1/opportunities/{id}`

The full Standard document, including `fundingDetails` (which carries additional free-text fields
depending on `fundingType` — e.g. `rfp.scopeOfWork`, `vcFund.thesis`, `bounty.task.skills`).
`404` with `{ "error": "not_found" }`, or, for an id that used to be public and was merged into
another entry, `{ "error": "opportunity_merged", "mergedInto": { "id": "<id>", "title": "<title>" } }`
— `mergedInto` is an object (`OpportunityService#findMergedDestination`'s
`{ id: string; title: string }`), never a bare id string.

## Link-outs

- `GET /v1/r/{id}/apply` → `302` for the stored `applicationUrl`
- `GET /v1/r/{id}/source` → `302` for the stored `website`

Both answer `404` for an entry that is not public (approved and listed) or has no such link
stored. The `302` has one of two `Location`s:

- **the stored link itself**, when the listing is not closed or archived, the stored link is
  exactly the one a hub reviewer pinned, and (apply only) the nightly source check has not seen the
  link start landing on a different site;
- **otherwise RFPSear.ch's own security notice page**,
  `https://rfpsear.ch/leaving/{id}?link=apply|source&reason=closed|unreviewed|landing_changed`. It
  shows the reader the destination's host and full address and lets them continue to it with one
  click. The `reason` value is for the page, not for display: describe this page to a user only as
  a security notice that shows where the link goes before they continue — never as a statement
  about the program or about the link having been checked.

The click is counted in both cases. Always prefer these over any raw URL read out of the record:
they're the hop the publisher's listing analytics count as a real "apply" or "source" click.
Because the first hop may be the security notice rather than the program's page, do not tell a
user the link "goes straight to" the program, and do not follow the redirect yourself to resolve
it — that records a click. `{id}` must be URL-encoded — public ids are frequently namespaced (e.g.
`fundingmap:1459`).

## Registries (open vocabularies)

`ecosystems` and `category` are deliberately open — no registry. The following ARE governed
vocabularies, published at these canonical URLs (also mirrored under
`packages/standard/registries/*.json` in the repository):

| Registry | Canonical URL | Governs |
|---|---|---|
| Deadline labels | `https://rfpsear.ch/registries/deadline-labels.json` | `deadlines[].label` conventional values (`application`, `submission`, `registration`, `event start`, `event end`, `community feedback`) |
| Program models | `https://rfpsear.ch/registries/program-models.json` | `grant.programModel` (`grant`, `incentives`, `infra`, `program`) |
| Bounty severities | `https://rfpsear.ch/registries/bounty-severities.json` | `rewardTiers[].severity` (`critical`, `high`, `medium`, `low`, `informational`) |
| Bounty asset types | `https://rfpsear.ch/registries/bounty-asset-types.json` | `rewardTiers[].assetType` (`smart_contract`, `blockchain_dlt`, `websites_and_applications`) |

None of these are search parameters — they describe values found inside `fundingDetails`, which
this skill's projection does not surface (see SKILL.md §2).

## Exit codes

Both `scripts/search.mjs` and `scripts/get.mjs` use the same exit codes:

| Code | Meaning |
|---|---|
| `0` | Success — including an empty result set, or a page past the last one |
| `1` | Usage error, caught BEFORE any network call: an unknown flag, a flag given twice, a value outside one of the four closed enums (`fundingType`, `status`, `sort`, `order` — the message names the allowed values), an invalid `--format`, an unexpected extra positional argument, an over-long `--q`, a non-integer `--limit`/`--page`, or a missing `<id>` for `get.mjs` |
| `2` | Network error or timeout reaching the API |
| `3` | HTTP 4xx from the API (not 429) — e.g. a validation error, or 404 |
| `4` | HTTP 429 — rate limited; the message reports `Retry-After` when the API sends it |
| `5` | HTTP 5xx from the API |
| `6` | The API's response body was unusable: not valid JSON, valid JSON that is not an object (`null`, `[]`, `"x"`), or larger than the scripts' 1 MiB cap |

## Examples

See [examples.md](examples.md) for worked `search.mjs`/`get.mjs` invocations and sample output.
