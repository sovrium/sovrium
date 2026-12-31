# US-ADMIN-CONFIG-INSTANCE: Read the facts the Developers docs pages compose themselves from

> **Feature Area**: Admin Dashboard — Config & Runtime Reflection
> **Schemas**:
>
> - API — `src/domain/models/api/admin/instance/instance.ts`
> - App (reflected) — `src/domain/models/app/index.ts` (`tables`, `auth.apiKeys`, `version`)
>
> **E2E Specs**: `specs/admin/config/instance.spec.ts`

---

## Overview

The console's `/api` and `/mcp` pages print addresses and commands an operator pastes straight into a shell. Every one of them is a function of the running app: the instance's own origin, the first declared table's name, whether API keys are enabled, and — the one nobody guesses right — the OAuth `application_type` a client registering on this origin must send.

This endpoint publishes those facts so both pages can be **configuration** rather than hand-written TypeScript.

What it deliberately does not publish is the finished artifact. There is no `registerCurl`, no joined example list, no `apiBaseUrl` ([DEC-117](../../../decisions.md)): `/api/admin/*` is in the published OpenAPI document, so a rendered string freezes the console's own prose and quoting into a contract other readers depend on, and forecloses translating a line the console wrote. `${origin}/api` is a composition the config performs with one substitution; publishing it would be the endpoint doing the page's job.

The counts are published **flat** — `mcpToolCountTable`, never `counts.table`. That is load-bearing rather than tidy: a config visibility predicate names ONE record field and has no path syntax, so a nested count is unreachable by the gate deciding whether a category heading renders at all.

---

## US-ADMIN-CONFIG-INSTANCE: Read the facts the Developers docs pages compose themselves from

**As a** business admin,
**I want to** read this instance's resolved origin, its declared tables, and the registration facts an AI client needs,
**so that** every address and command the console prints is one I can copy and run, on the instance I am actually administering.

### Response

```json
{
  "origin": "https://app.example.com",
  "version": "1.4.0",
  "apiKeysEnabled": true,
  "oauthApplicationType": "web",
  "exampleTable": "clients",
  "tableCount": 4,
  "tables": [{ "name": "clients" }, { "name": "plans" }],
  "mcpToolCount": 2,
  "mcpToolCountTable": 2,
  "mcpToolCountAction": 0,
  "mcpToolCountAutomation": 0,
  "generatedAt": "2026-09-06T10:00:00.000Z"
}
```

`origin` follows the resolution order both docs pages use: the operator's declared `BASE_URL`, else the proxy-set forwarding headers, else the request URL. Behind a reverse proxy the request the server sees is the internal one, so `BASE_URL` wins outright — handing a developer the internal address would hand them an unreachable host.

`oauthApplicationType` is computed, not configured. An `http` loopback redirect URI is legal only for a `native` client (RFC 8252 §7.3); every other origin is genuinely `web`. Omitting the field defaults a client to `web`, which is refused `400 invalid_redirect_uri` on the zero-config self-hosted posture — so a console printing a registration body without it hands the operator a command that cannot work.

The engine and its releases are facts too, and all optional: `engineVersion` is always sent, and the others come from the last release check ([DEC-1751](../../../decisions.md), DEC-2012), which this read never starts and never waits on.

| Field                | Up to date | Update available            | Security update | Unknown  | No check made |
| -------------------- | ---------- | --------------------------- | --------------- | -------- | ------------- |
| `releaseStatus`      | the word   | the word                    | the word        | the word | absent        |
| `releaseCheckedAt`   | present    | present                     | present         | present  | absent        |
| `latestVersion`      | present    | present                     | present         | absent   | absent        |
| `securityAdvisories` | `[]`       | `[]`, or absent when unread | one or more     | absent   | absent        |

When a check fails after one that found an update or an alert, all of these stay as the earlier check left them, `releaseCheckedAt` included, and a sixth, `releaseCheckFailedAt`, dates the failure. It is absent in every other case: an `unknown` status is itself the failed check's, and `releaseCheckedAt` dates it.

`tables` is in **declaration** order and capped by an optional `limit` param, so the example block folded from it names the same table the single-call examples do.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-CONFIG-INSTANCE-001        | The endpoint reports the resolved origin, declared tables and counts of a running app                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-CONFIG-INSTANCE-002        | An http loopback origin reports the `native` application type                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-CONFIG-INSTANCE-003        | An anonymous caller gets 404, never 401 or 403                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-CONFIG-INSTANCE-004        | The payload carries no rendered curl, joined example, or heading                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-CONFIG-INSTANCE-005        | The endpoint names what the instance runs on: `bootedAt` (when this instance last booted, the same instant on every read until it boots again), `database` (`sqlite` or `postgresql`), `storage` (the provider the storage status reads) and `aiProvider` (the provider the AI precedence would call, `null` when the app declares nothing that calls one), and never an address, password or key of any of them | ✅     |
| ADMIN-CONFIG-INSTANCE-006        | The endpoint names the engine version (`engineVersion`) apart from the app's own `version`, and a newer release by `latestVersion` and `releaseCheckedAt`; an empty `securityAdvisories` says the advisories were read and none covers this version                                                                                                                                                              | ✅     |
| ADMIN-CONFIG-INSTANCE-007        | On a security update, `securityAdvisories` lists each published advisory covering the running version, gravest first, with its identifier, severity, summary, address and `fixedIn`, null while no release fixes it                                                                                                                                                                                              | ✅     |
| ADMIN-CONFIG-INSTANCE-008        | What the check could not read is left out, never filled in: no `latestVersion` when the status is `unknown`, no `securityAdvisories` when the advisories were refused                                                                                                                                                                                                                                            | ✅     |
| ADMIN-CONFIG-INSTANCE-009        | With the release check switched off, the endpoint still names the engine version and says nothing about releases                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-CONFIG-INSTANCE-010        | When a check fails after a security alert was found, the endpoint keeps the status, the newest version, the advisories and `releaseCheckedAt` of the check that found it, and dates the failure in `releaseCheckFailedAt`. A restart within the day keeps both instants without asking again, and the next check that answers removes `releaseCheckFailedAt`                                                     | ✅     |
| ADMIN-CONFIG-INSTANCE-REGRESSION | An operator reads every fact the two docs pages compose themselves from                                                                                                                                                                                                                                                                                                                                          | ✅     |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/instance/instance.ts` (`instanceFactsResponseSchema`, `oauthApplicationTypeSchema`, `instanceTableSchema`)
- **Origin resolution**: `src/presentation/api/mcp/auth.ts` (`resolveBaseUrl`) and its proxy-header-aware sibling in `seo-routes.ts`
- **Application-type rule**: RFC 8252 §7.3 — the three loopback hosts
- **Tool counts**: `src/domain/models/app/admin/admin-mcp-tool-listing.ts` (`listMcpTools`)
- **Route registration**: `src/presentation/api/admin/overview-routes.ts` (`chainAdminRoutes`)
- **Guard wiring**: `src/presentation/api/compose-api-routes.ts` — `authMiddleware` + `requireAdminTier`, pattern at the `/api/admin/env` pair
- **Consuming surfaces**: `src/admin/config/pages/developers/api.ts`, `src/admin/config/pages/developers/mcp.ts`
- **E2E Spec**: `specs/admin/config/instance.spec.ts`

---

## Implementation Notes

**Authorisation.** A read-only reflection of the running configuration, so ADR-022 (A1) governs it exactly as it governs `/api/admin/config/schema` and `/api/admin/env`: reading is observability, mutating is authoring. There is no request schema because there is nothing a caller can send but a page size. The anti-enumeration 404 is wired upstream by `requireAdminTier()`, which 404s both the missing-session and the wrong-role caller.

**Nothing here is a secret.** No value, no credential, no path on the host. `tables` carries names only — the per-table roll-up has its own endpoint, and two projections of one entity are two figures that eventually disagree.

**`Cache-Control: no-store`.** The resolved origin depends on the request that asked, so a shared cache holding this answer would hand one operator another's origin.
