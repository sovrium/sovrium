# OAuth Server — Limits on Clients Identified by a Metadata Document

> **Feature Area**: Authentication - OAuth Server Mode (Client ID Metadata Documents)
> **Schema**: none (engine behaviour; Better Auth `cimd` plugin wired in `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`)
> **E2E Specs**: `specs/authentication/oauth-server/metadata-document-limits.spec.ts`

---

## Overview

With MCP on, a client may identify itself by the https URL of its metadata document (`US-AUTH-OAUTH-SERVER`, -032…-040). The app fetches that URL before anyone signs in, so a stranger can make the server fetch any address and store a client row for every valid document. This story keeps that door open for Claude and bounded for everyone else: strangers get a small budget, a client people already connected never waits behind them, a stored client survives a short outage of its host, and clients nobody connected are cleared every night. The numbers and why: DEC-1723.

---

## US-AUTH-OAUTH-SERVER-METADATA-DOCUMENT-LIMITS: Strangers cannot crowd out a connected client

**As a** developer whose app people connect to Claude by signing in,
**I want to** the app to limit what an anonymous caller can make it fetch and store, without ever slowing a client my users already connected,
**so that** a working connector keeps working whoever floods the sign-in endpoints, and the client table does not grow without bound.

### How It Works

- **Connected or not.** A metadata-document client is _connected_ when it holds a consent, or an access or refresh token that has not expired. Any other https `client_id` is a stranger's.
- **A stranger's budget.** A request to an OAuth endpoint that resolves a client, naming a stranger's https `client_id`, counts against 10 per address, 10 per origin of that client id and 60 for the whole server, per rate-limit window (`RATE_LIMIT_WINDOW_SECONDS`, 60 s by default). Past any of them: `429`, `Retry-After`, the shared `RATE_LIMITED` envelope, no redirect, and nothing is fetched or stored. A connected client's requests count against none of them.
- **A short outage of the document's host.** When a stored client's document cannot be fetched again (no connection, a timeout, a `5xx`), the stored client keeps working for 24 hours after its document was last read. After that its requests are refused as `invalid_client` until the document answers.
- **Clients registered anonymously.** With `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`, the engine marks each client it registers without a session. The sweep deletes a marked client that never received a consent or a token once it is 24 hours old. A client registered by an administrator, by an automation, the engine's own resource-server client and every client registered before this mark existed are never swept. Each server process accepts at most 60 anonymous registrations per rate-limit window, beside the 20 per address. Only a registration that stores a client counts against the 60; a request refused as malformed counts only against its address's 20.
- **The nightly sweep.** At 03:30 the expired-row sweep deletes each metadata-document client that has no consent and no token and was stored more than an hour ago. The next attempt stores it again from its document. Registered clients and connected ones are never deleted by it.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                                                                                                                    | Status |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-OAUTH-SERVER-045                        | An address that named 10 unknown https client ids in one window is refused the 11th with `429`, `Retry-After` and the `RATE_LIMITED` envelope, before any fetch and with no row stored; another address is not refused, and a client people already connected still goes through from the refused address, at `/authorize` and for a refresh | ✅     |
| APP-AUTH-OAUTH-SERVER-046                        | Once 10 unknown client ids on one origin were named in a window, an 11th on that origin is refused before any fetch, from any address, and a connected client whose document lives on that origin still has its document fetched and its refresh granted                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-047                        | When a connected client's document cannot be fetched again because its host stopped answering, the stored client keeps refreshing its tokens for up to 24 hours after its document was last read; past 24 hours the refresh is refused `400 invalid_client`                                                                                  | ✅     |
| APP-AUTH-OAUTH-SERVER-048                        | The expired-row sweep deletes each metadata-document client with no consent and no token stored more than an hour ago, keeps a connected one, a newer one and every registered client, reports how many it deleted, and a deleted client is stored again by its next sign-in attempt                                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-074                        | The expired-row sweep deletes a client registered anonymously more than 24 hours ago that never received a consent or a token, keeps a connected one, a newer one, one an administrator registered and the engine's own resource-server client, and reports how many it deleted as `registeredClients`                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-075                        | With anonymous registration open, the 61st anonymous registration in one rate-limit window is refused with `429`, `Retry-After` and the `RATE_LIMITED` envelope even from an address under its own limit, and nothing is stored, while an administrator still registers a client                                                             | ✅     |
| APP-AUTH-OAUTH-SERVER-077                        | With anonymous registration open, registrations refused as malformed do not spend the 60 of the window: after 60 of them from addresses under their own limit, a well-formed anonymous registration is accepted and its client is stored                                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-METADATA-LIMITS-REGRESSION | A stranger floods the sign-in endpoints of an app people connected Claude to, and Claude keeps working through an outage and the nightly sweep                                                                                                                                                                                               | ✅     |

### Implementation Notes

- **Before any fetch.** The budgets live in Sovrium's middleware ahead of the sign-in library, which resolves a client (and fetches its document) before it checks the session. The library's own `isMetadataDocumentUrlAllowed` gate is too late: the library spends its server-wide and per-origin fetch budget before calling it.
- **Why a connected client is exempt.** The library's budgets (120 fetches a minute, 30 per origin) are shared by every caller. Capping strangers at 60 and 10 leaves the rest for connected clients' refreshes, one per client per hour while its document is cached, so a capacity refusal of a connected client cannot be caused from outside.
- **Clock-free specs.** -046 and -047 restart the server on the same database to empty the in-memory document cache, so the next request has to fetch. -047 ages the stored client's `updated_at` past 24 hours in the database instead of waiting. -048 ages `created_at` and triggers the sweep through `POST /api/internal/auth/prune-expired` with the scheduler token. -045 and -046 tell callers apart with `TRUSTED_PROXY_HOPS=1` and `X-Forwarded-For`.
- **Transient, not refused.** For -047 the outbound fetcher must report an unreachable host as a transient network failure (its cause chain carrying the connection error's code), never as a policy refusal; a private address or an egress allow-list refusal stays terminal.

- **Anonymous registrations (-074, -075).** The mark is written at `/api/auth/oauth2/register` when the request carries no session, in the client's metadata (as `sovrium-automation` is for automation clients), and the sweep selects on it: a whitelist, so a row without the mark is never a candidate. The server-wide budget counts only anonymous registrations, sits beside the per-address limit in Sovrium's middleware, and stores nothing on a refusal. -074 ages `created_at` in the database instead of waiting.
- **What each budget counts (-077).** The 20 per address counts every request to the endpoint, well-formed or not: it is the junk filter, and it stays as it is. The 60 for the server counts only registrations that store a client: a request refused for its body (an unusable redirect address, a name over the bound, a missing field) spends nothing of it. The 61st registration that would store a client is refused before anything is stored (-075). A client identified by its metadata document never goes through registration and is never counted here (its own budgets are above).
- **One budget per process.** Every request budget in the engine is held in the memory of the process that answers (`src/infrastructure/process/sliding-window-limiter.ts`), so a budget is counted per process.
- **A consent whose client was swept (DEC-1736 A1).** The sweep only takes a client a day old with nobody connected. A consent that points at no client grants nothing: the authorization and the token endpoint both look the client up and answer `invalid_client`, no screen shows it, and it is erased with the person's account.

### Implementation References

- **Decision**: DEC-1723, DEC-1736 (`docs/user-stories/decisions.md`)
- **CIMD wiring**: `src/infrastructure/auth/better-auth/plugins/oauth-server.ts` (`clientMetadataDocumentPlugins`: `metadataStaleIfError`)
- **Outbound fetcher**: `src/infrastructure/auth/better-auth/plugins/client-metadata-fetch.ts`
- **Library resolver**: `vendor/better-auth/packages/cimd/src/resolver.ts` (fetch policy, cache, stale-if-error)
- **Sweep**: `src/infrastructure/database/auth-expired-rows-sweep.ts` (`purgeExpiredAuthRows`)
- **Rate limits**: `src/docs/operations/rate-limits.md`
- **Parent story**: `US-AUTH-OAUTH-SERVER` (`docs/user-stories/as-developer/authentication/oauth-server.md`)

---

## Coverage Summary

| User Story                                    | Title                                         | Spec Count       | Status   |
| --------------------------------------------- | --------------------------------------------- | ---------------- | -------- |
| US-AUTH-OAUTH-SERVER-METADATA-DOCUMENT-LIMITS | Strangers cannot crowd out a connected client | 7 + 1 regression | Complete |
