# ADR 029: Adopt `@better-auth/mcp` and the MCP SDK v2 handler

**Status**: Accepted. Amended by A1 and A2 below.
**Date**: 2026-08-26
**Decision Makers**: Founder + Architecture Review
**Supersedes**: [MCP Server Custom Implementation (ADR-011)](./011-mcp-custom-implementation.md)
**Related**: [Effect 4 Migration (ADR-026)](./026-effect-4-migration.md), [Admin Dashboard Read-API (ADR-012)](./012-admin-dashboard-read-api.md), [Schema declares the business, the engine owns the mechanics (ADR-069)](./069-schema-declares-business-engine-owns-mechanics.md)

---

## Amendments

### A1 (2026-12-03) — older MCP clients are served, a connector outlives a sign-out, and clients identify themselves by metadata document (reverses D5's `legacy: "reject"`, amends D8, takes Alternative D)

**Origin.** The programme "connect any Sovrium app to Claude Desktop by OAuth sign-in": a person
pastes the app's `/mcp` address into Claude, signs in with their own account, approves, and
Claude works with exactly that account's permissions. Three rulings of 2026-12-03 change
this ADR. A correction of the text on bearer validation is recorded last.

**A1.1 — D5 reversed for the protocol era: clients older than `2026-07-28` are served.**
The HTTP MCP endpoint serves a client speaking a protocol revision older than `2026-07-28`
through the SDK's stateless legacy mode (`createMcpHandler(..., { legacy: 'stateless' })`)
instead of refusing its handshake. `2026-07-28` traffic is served exactly as before.

- **Why.** Anthropic's documentation does not confirm which protocol revision the hosted Claude
  clients speak. A refused handshake locks a target client out entirely, which is this ADR's own
  revisit trigger 5. Serving both eras costs one SDK option; guessing wrong costs the feature.
- **What stays of D5.** The clean break for credentials stands: no token shape or registration
  from before the migration is honoured. Only the protocol-era half (`legacy: "reject"`) is
  reversed. The "Negative" consequence _`legacy: "reject"` is a hard cutover_ no longer holds
  once this lands.
- **Bound.** Stateless legacy serving answers each request with a fresh server from the same
  factory, so authentication, the caller's role, rate limits and the audit trail apply to a
  legacy request exactly as to a modern one. The SDK answers a 2025-era `GET`/`DELETE` session
  operation with `405`; the endpoint's own `GET` (SSE) route keeps its current behaviour.
- **Status.** Decided (`src/presentation/api/mcp/routes.ts`, and the reversal
  of `APP-AI-MCP-DISCOVERY-007`).

**A1.2 — D8 amended: signing out of the browser does not disconnect a connector.**
A connector that holds a refresh grant (`offline_access`) is not ended by its owner signing out
of the app in a browser. What ends it is the person disconnecting it, a ban, a password reset,
the account's deletion, or an administrator disconnecting it for her (below). Each access token
still follows the session it was issued under, so an access token stops working when that
session ends; the connector then obtains a new one through its refresh grant, which only the
events above revoke.

- **Why.** People sign out of a web app routinely, and a connector that silently dies with every
  sign-out reads as broken. The grant is the person's own, given on a consent screen; ending it
  is a deliberate act (disconnect) or a security event (ban, password reset, deletion), never a
  side effect.
- **What stays of D8.** The deliberate deviation from upstream stands: a token is never accepted
  on its signature alone, and revocation is observed on the next request. Back-channel logout
  remains a requirement; what changes is which events count as the person leaving.
- **The operator's disconnect (added 2026-12-04, DEC-1727 point 8).** An administrator can end
  one client's connection to one account from the operator console's MCP page (`/_admin/mcp`,
  `POST /api/admin/mcp/clients/:id/disconnect`). It ends the connection exactly as the person's
  own disconnect does: the consent removed, the refresh tokens revoked, the outstanding access
  tokens refused on their next request. It does not stop the person connecting again; that is a
  ban. It is confirm-gated, writes one `ai_client.disconnected` audit entry ("Disconnected an AI
  client") naming the grant and the client, never a token, and sits on the editor-only write
  list (`EDITOR_ONLY_WRITES`): a read-only operator, a stranger, and an id that names no
  standing grant all get the same 404.
  - **Why the read-only console may do it.** [ADR-022](./022-admin-dashboard-operational-data-console.md)
    D1 makes the console read-only for configuration, not for runtime data: it already ends an
    account's sessions, bans it, revokes its API keys and disconnects app connections. A grant is
    runtime data the person gave on a consent screen, and an operator who sees an unexpected
    client on an account needs to end it without banning the person. Nothing in the
    configuration changes, so ADR-022 D2 and D3 are untouched.
- **Status.** Implemented: the person's "Connected apps" page with
  Disconnect (DEC-1725), the token check reading whether the connection still stands and the
  specs for each ending event (DEC-1726), and the operator's list and disconnect (DEC-1727).
  A sign-out needed no code: the sign-in library already keeps an `offline_access` refresh
  token alive past the end of its session.

**A1.3 — Alternative D taken: CIMD is on whenever MCP is on.**
`cimd()` from `@better-auth/cimd` is composed after `mcp()` whenever the MCP endpoint is mounted
(`MCP_ENABLED`), with the `mcp-2026-07-28` metadata profile. A client may then identify itself
by an `https` URL as its `client_id`; the server fetches the Client ID Metadata Document at that
URL and validates it. There is **no schema key and no environment variable** for it. Anonymous
dynamic client registration stays **off** by default
(`SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION`, unchanged).

- **Why now, ahead of trigger 3.** Trigger 3 (DCR removed from the MCP spec) has not fired. The
  CIMD section's "wrong moment" was the 2026-08 migration, when the authorization server, the
  token format, the protocol version and the dispatcher all moved at once; none of them is
  moving now. Claude identifies itself with a metadata document, and with anonymous registration
  off there is otherwise no way for it to become a client without an operator registering it by
  hand. CIMD is DCR's successor, as the CIMD section already said.
- **Why no key.** How a client identifies itself to the authorization server is engine
  mechanics, not a statement about the business (ADR-069's business test, rule C1). An operator
  who wants MCP clients wants them able to connect; there is no single right value other than
  "on with MCP".
- **Scope.** Only with MCP on. The OAuth server itself is built for every app with sign-in
  (the "Blast radius" section), so CIMD composed unconditionally would reach apps that never
  serve MCP; it does not.
- **Network boundary.** Fetching a URL a client names is outbound egress on attacker-chosen
  input. The plugin requires a transport that resolves the host once, refuses special-use
  addresses, pins the connection to the checked address and refuses redirects. That transport
  goes through Sovrium's own egress guard (`src/infrastructure/egress/`), so the operator's
  outbound policy (declared proxy, private-host allowances) applies to it as to every other
  outbound request; the plugin's ready-made Node transport bypasses that policy.
- **Consent.** The consent screen names the host the document came from ("identified by
  `<host>`") and never says "verified": a metadata document proves control of a URL, not
  who the client is.
- **Status.** The dependency is pinned exactly (`1.7.28` when this was written), in lockstep with the rest of the
  Better Auth family, and held by `Vendored Snapshot Drift`
  (`scripts/baselines/vendored-snapshots.json`).

**A1.4 — Correction of the text: the resource server checks tokens in-process.**
The Decision table and D8 describe bearer validation as `requireMcpAuth` (JWKS-local) with a
database revocation predicate in front of it. The token is checked in the same process, never by
an HTTP request from the app to itself:
`src/infrastructure/auth/better-auth/mcp-token-check.ts` calls the provider's introspection as a
function (`auth.api.oauth2Introspect`), never as an HTTP request, re-checks issuer, audience,
expiry and any DPoP binding on the answer, and answers every failure with a 401 carrying the
RFC 9728 challenge. Nothing on that path is derived from the request's URL or `Host`.
Introspection re-reads the token's session and client, and the check also accepts
an OAuth access token only while its person still holds a consent for its client given no later
than the token was issued (DEC-1726 point 3). That is how D8's "never on the signature alone" is
met.

**References.** DEC-1713 (an MCP caller gets exactly what the records API gives the same
person, whichever credential she uses), DEC-1714 (the parity follow-ups), DEC-1715 (sign-in
keeps refusing a plain-http public `BASE_URL`), all in `docs/user-stories/decisions.md`.

### A2 (2026-12-05) — the tool catalogue follows the account, not an `aiAccess` opt-in

DEC-1741 removes `aiAccess` from the schema, breaking, in 0.49.0. A1's "Claude works with exactly
that account's permissions" now holds for the catalogue too: every table is its five tools and
every manual automation one tool, each offered exactly where the records API or the trigger route
would admit the caller, and action templates are no longer tools. What this ADR says of the
transport, the token check, the role bridge and `tools/list` filtering is unchanged; the
action-template tier of the `tools/call` resolver chain in the ADR-011 table below is gone, and a
`{app}_action_{name}` call answers `-32601`. A config still carrying the key is refused at
validation with a migration line (ADR-039 D1).

---

## Context

[ADR-011](./011-mcp-custom-implementation.md) (2026-05-09) decided that Sovrium's inbound
MCP server stays hand-rolled against the JSON-RPC 2.0 wire format rather than adopting
`@modelcontextprotocol/sdk`. Its Permitted-SDK-Use table marked _"importing the SDK's
`Server` class or transports anywhere in `src/`"_ as **Forbidden**.

This ADR reverses that. ADR-011 is superseded, not amended, and its reasoning is left
intact — it was a correct decision on the evidence available in May 2026, and the record
of _why_ it was correct is worth more than a retrofitted rewrite.

### What ADR-011 claimed, checked against `src/` on 2026-08-26

A supersede that misdescribes what it replaces is worse than none, so every load-bearing
claim was re-verified rather than assumed.

| ADR-011 claim                                                                | Status today                                                                                                                                                                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Implementation lives in `route-setup/mcp-*.ts`                               | **Stale (paths).** Moved to the `route-setup/mcp/` subdirectory; every filename lost its `mcp-` prefix. Each of ADR-011's ten file paths is now wrong.                                |
| 3,805 LOC total                                                              | **Stale (numbers).** 3,480 LOC across the ten `src/` files, plus `specs/fixtures/mcp.ts` at 323 (unchanged) — 3,803. Per-file drift up to ±16 lines; `internals.ts` is 364, not 377.  |
| Protocol pinned at `2024-11-05` in a single location                         | **True in `src/`, understated in `specs/`.** One site: `mcp/routes.ts:289`. But the literal is asserted at **22 sites across 4 spec files**, not just DISCOVERY-001.                  |
| `tools/call` is a 5-tier resolver chain                                      | **True, and split across two files.** `routes.ts` claims audit-list → internals; `tool-call.ts` then claims automation → action-template → table-CRUD.                                |
| Envelope construction centralized in `tool-call-helpers.ts`                  | **True.** `jsonRpcSuccess` / `jsonRpcError` remain the chokepoint.                                                                                                                    |
| 1,322 LOC of auth/RBAC/rate-limit/audit is "irrelevant to the SDK"           | **False today** — see below. This is the premise failure that ends ADR-011.                                                                                                           |
| Mitigation: quarterly schema-diff against SDK Zod schemas, types-only import | **Never performed.** `@modelcontextprotocol/sdk` appears nowhere in `package.json`, `src/`, `specs/`, or `scripts/` — only as documentation URLs. The forcing function never existed. |

The last two rows are the substance of this decision.

### Why ADR-011 no longer governs

**It is not that trigger #1 fired cleanly.** ADR-011's cost model rests on one line of its
migration table: _"Auth / RBAC / rate-limit / audit — 1,322 LOC — unchanged (SDK is
irrelevant here)."_ That was true of `@modelcontextprotocol/sdk`, which has no opinion on
identity. It is **not** true of `@better-auth/mcp`, which did not exist when ADR-011 was
written and which addresses precisely that 1,322 LOC. ADR-011 reasoned about a JSON-RPC
dispatcher; the decision now on the table is an **authorization-server** decision that
happens to carry a dispatcher with it.

Compounding it: the MCP authorization story moved. Dynamic Client Registration — the
mechanism Sovrium's OAuth server is configured around — is **deprecated** by the spec, DPoP
sender-constrained tokens arrived, and the wire protocol has revised past `2024-11-05` four
times. ADR-011 predicted its own failure mode here (_"the `2024-11-05` pin will silently
stay current past its useful life"_) and named a quarterly schema-diff as the mitigation.
That task was never run. The predicted decay happened on schedule, unobserved.

## Decision

**Adopt Better Auth's MCP integration broadly, and lift ADR-011's SDK prohibition.**

Concretely, four replacements, taken together as one change-set:

| Concern                        | Today                                                                     | After                                                     |
| ------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| OAuth 2.1 authorization server | `oauthProvider()` + `jwt()` (`plugins/oauth-server.ts`)                   | `mcp()` + `jwt()` from `@better-auth/mcp`                 |
| Bearer validation              | `resolveCaller` / `resolveOauthCaller` (`mcp/auth.ts`, 258 LOC)           | `requireMcpAuth` (JWKS-local, DPoP-aware)                 |
| JSON-RPC dispatch              | Hand-rolled (`mcp/routes.ts` + `mcp/tool-call.ts`, 1,056 LOC)             | `createMcpHandler` from `@modelcontextprotocol/server` v2 |
| RFC 9728 resource metadata     | Hand-served (`better-auth-routes.ts`, `setupOauthProtectedResourceRoute`) | Served upstream at the well-known root                    |

Upstream is explicit that these are not composable with the old plugin: _"`mcp()` is the
OAuth provider. Do not also register a separate `oauthProvider()` plugin in the same app."_
This is a replacement, not an addition.

`createMcpHandler` is exported by **`@modelcontextprotocol/server` v2**, not by Better
Auth. Better Auth's contribution is the wrapper: `requireMcpAuth` (formerly `withMcpAuth`)
and `createMcpProtectedRequestHandler` (formerly `mcpHandler`).

### What is given up

Broad adoption discards the two things ADR-011 §2 and §3 exist to protect. Naming the cost
honestly is the point of writing this down — an ADR that undersells its cost is how the
next revisit gets made blind.

1. **The 5-tier `tools/call` resolver chain.** `createMcpHandler` registers tools
   individually; it has no equivalent of "let each tool family claim its own names in
   order". The ordering of that chain is deliberate: the audit-list tool is probed
   first.

   That order holds the **column projection** (rationale restated 2026-08-27). `handleAuditListCall`
   selects 12 named columns, so the answer carries those and nothing else. The ordering is therefore
   a property of what the answer holds, pinned by `APP-AI-MCP-AUDIT-011` beside `-008`, and it is
   kept through the rebuild. See DEC-097.

2. **~364 LOC of registry-driven `_list`/`_read` auto-generation** (`mcp/internals.ts`),
   which walks `InternalTableRegistry` and emits two tools per entry, with per-entry
   `denylistFields` stripping applied in **both** camelCase and snake_case so a secret
   cannot cross the wire under either driver casing.

Both must be **rebuilt** on the v2 handler, not ported. The generator becomes a
registration loop rather than a resolver; the ordering constraints become explicit
registration-time properties. This is real work with real regression risk, and the
denylist stripping is re-established with its own tests.

**This decision is not justified by LOC.** ADR-011's arithmetic (−50 LOC, 1.3%) was sound
and is not being disputed. The justification is conformance: Sovrium stops owning an OAuth
2.1 resource-server implementation and a JSON-RPC dispatcher whose spec has moved four
times underneath it.

### What has no upstream equivalent and stays hand-rolled

Each verified against `src/presentation/api/mcp/` (W5b moved the subtree out of
`route-setup/`; the files and their names are unchanged).

**1. The `McpCaller` role bridge — the part to build first.**

`requireMcpAuth` _"checks the access token locally against the JWKS without a database
round trip"_ and _"passes the verified access-token claims as a second callback argument,
not as a database record."_ Sovrium needs `{ role, userId }`: the `role` drives
`tools/list` filtering (`filterToolsForRole`), and the `userId` drives Z-3 row-level
`user_access` enforcement at `tools/call` time.

The bridge reads the user record and maps its role through `mapUserRoleToMcpRole`. Reading the
record is mandatory: the role is taken from the database, never from the claims alone, and a caller
whose role is absent is refused rather than given a default. The rule is that a caller never sees a
tool their role does not permit.

**2. MCP rate limiting** (`mcp/rate-limit.ts`, 254 LOC) and **audit**
(`mcp/audit.ts`, 361 LOC). Both are Sovrium concepts — per-role/per-token windows and the
`system.ai_tool_calls` trail — with no upstream counterpart.

**3. `MCP_AUTH_STRATEGY: 'token'`** — a Sovrium-only concept with no OAuth analogue at all.
See D7.

### The protocol-version jump

`2024-11-05` → `mcp-2026-07-28`, with `legacy: "reject"` (accept only the stateless
protocol; refuse older handshakes).

ADR-011 §4 pinned the old version deliberately, because _"client compatibility (Claude
Desktop, Cursor, Continue) lags the spec."_ That reasoning was correct in May 2026 and no
longer governs for two reasons: the lag has closed on the clients Sovrium actually targets,
and `2024-11-05` is now four revisions stale — the pin has stopped being a compatibility
choice and become an unmaintained default. Rejecting legacy is also the deliberate choice
against carrying two protocol code paths, consistent with D5.

**The jump is loud, not silent.** The literal `'2024-11-05'` is asserted at 22 sites across
`specs/ai/mcp/server-discovery.spec.ts`, `server-transport.spec.ts`, `server.spec.ts`, and
`server-auth-oauth.spec.ts`. `APP-AI-MCP-DISCOVERY-001` names the version in its own test
title. A change that missed a fixture cannot go green by accident.

### Blast radius — the asymmetry that matters most

`MCP_ENABLED` defaults to **`false`** (`src/domain/models/process-env/mcp.ts:165`, applied at
`:195`; the route is not mounted at all when false, `:236`). So every change to the
dispatcher, the tool generators, the rate limiter, and the audit trail reaches **opt-in
instances only**.

The OAuth server is the opposite. `buildOauthServerPlugin` is in `buildAuthPlugins`
unconditionally (`auth.ts:184`) and returns `[]` only on `if (!authConfig) return []`
(`oauth-server.ts:50`). `setupOauthProtectedResourceRoute` is gated the same way
(`better-auth-routes.ts`). **Every auth-enabled app already runs an OAuth 2.1 authorization
server, whether or not it has ever enabled MCP.**

Replacing `oauthProvider()` with `mcp()` therefore lands on apps that will never serve a
single MCP request — every self-hosted instance that configured `app.auth`. This is the single most important
thing for a future reader to understand about this change: **the MCP half is opt-in; the
OAuth half is not.** Sequence and test accordingly — a regression here breaks sign-in
surfaces that have no relationship to MCP.

### `@better-auth/cimd` is skipped — deliberately, and with a shelf life

> **Taken 2026-12-03 (A1.3).** CIMD is now composed whenever MCP is on. The section below is
> the reasoning the skip was decided on.

CIMD (Client ID Metadata Documents) lets clients advertise identity via a metadata document
instead of registering dynamically. Upstream calls it _recommended_, not mandatory, and says of the
implicitly."_ CIMD is DCR's **successor** rather than an alternative to it. A1.3 states which
registration paths the server composes.

## Founder decisions recorded as context

Taken before this ADR; the design was built under them.

### D5 — clean break

> **Amended 2026-12-03 (A1.1).** The protocol-era half is reversed: older clients are served
> through `legacy: 'stateless'`. The credential clean break below stands.

No compatibility shim, no dual-path validation. All MCP clients re-register and
re-authenticate once. Existing bearer tokens and registered OAuth clients are **not**
preserved. This is what makes `legacy: "reject"` coherent and what keeps the role bridge
from having to serve two token shapes.

### D7 — `MCP_TOKEN_*` static tokens are retired in favour of API keys

Direction only; the migration is a separate change-set. The reason is structural: an API key belongs
to a user, is stored hashed and can be revoked on its own, so the row-level `user_access` rules of Z-3
apply to its caller as they do to an OAuth caller. A static token is an environment value that names a
role and no user, so the role's RBAC is its whole authority.

`MCP_AUTH_STRATEGY: 'token'` has no upstream equivalent and would have to be hand-rolled
alongside `requireMcpAuth` regardless. Retiring it removes that obligation rather than
porting it.

### D8 — a database revocation predicate in front of `requireMcpAuth`

> **Amended 2026-12-03 (A1.2, implemented):** a sign-out no longer ends a connector
> holding a refresh grant. **Mechanism corrected (A1.4):** tokens are checked by in-process
> introspection, not by `requireMcpAuth` plus a separate predicate.

**This is a deliberate deviation from upstream and is documented as such.**
`requireMcpAuth` validates locally against the JWKS with no database round trip, so it
structurally **cannot** observe revocation: a revoked token stays cryptographically valid
until it expires. Back-channel logout is a founder acceptance criterion, so Sovrium runs a
database check ahead of it.

Two facts frame it:

1. **What the predicate reads.** Existence, expiry and `revoked`. Since better-auth 1.7
   (re-derived 2026-08-26 against the shipped schema), `oauth_access_token` and
   `oauth_refresh_token` each carry a nullable `revoked` timestamp in both dialects
   (`auth/better-auth/schema-tables.ts:367,331`;
   `database/drizzle/schema-sqlite/auth-tables.ts:366,330`), landed by migration `0011`.

2. **It adds no cost.** An authenticated MCP request reads the token and the user's role. The role
   bridge (above) keeps the user lookup regardless, so D8's revocation predicate is the only
   addition, and the net change is zero or better.

## Consequences

### Positive

- Sovrium stops maintaining an OAuth 2.1 / OIDC resource-server implementation and a
  JSON-RPC dispatcher against a spec that revised four times in twenty-one months.
- DPoP sender-constrained tokens arrive without Sovrium implementing DPoP.
- RFC 9728 resource metadata is served upstream; `setupOauthProtectedResourceRoute` and its
  hand-maintained document shape are deleted.
- Protocol-version conformance becomes a dependency bump rather than a manual diff — the
  forcing function ADR-011 needed and never built.
- The `mcp/auth.ts` bearer-validation surface (258 LOC) shrinks to a role bridge plus a
  revocation predicate.

### Negative

- **The resolver chain and the internals generator are rebuilt, not ported.** The ordering
  constraint (the audit-list column projection, 2026-08-27) and the dual-casing denylist
  stripping are re-established with their own tests. This is the largest regression
  risk in the change-set.
- **The always-on OAuth surface is touched.** Every auth-enabled app is affected by a change
  whose motivation is a feature most of them do not use.
- **`legacy: "reject"` is a hard cutover.** Any client that cannot negotiate
  `mcp-2026-07-28` stops working with no fallback, by design (D5).
- **A deliberate divergence is now carried.** The D8 predicate re-introduces a database
  dependency that upstream deliberately removed. It must be re-justified at each better-auth
  bump, not silently inherited.
- **DCR is a mechanism the spec deprecates** — see the CIMD section and trigger 3.
- **Bearer-token distribution becomes wholly OAuth-shaped** once D7 lands. Operators who
  used `MCP_TOKEN_ADMIN` for scripted access need an API-key path before that removal, not
  after.

### Sequencing — this decision was blocked, and by something already documented

`@better-auth/mcp` is a **better-auth 1.7+** package, so the 1.7 upgrade is a **prerequisite** of
this work rather than a part of it. The prerequisite is met: the upgrade from `1.6.26` shipped on
2026-08-26 at an exact `1.7.1`, `overrides` pin and vendored snapshot included, and its schema delta
landed as migration `0011` on both dialects.

Its three entry criteria, measured 2026-08-26:

| Criterion                                                                      | Measured 2026-08-26                                                                                                                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1 — CI runs the drift/quality gates                                           | **Satisfied.** The CI workflow runs `format:check`, `scripts/quality/check-drift.ts`, committed-secrets, and the dependency audit, each with its own vacuity guard. |
| E2 — `scripts/drift/check-released-migration-immutability.ts` exists and wired | **Satisfied.** It runs as a named step inside `check-drift.ts` (`Released Migration Immutability`).                                                                 |
| E3 — a deliberate decision that Sovrium wants something 1.7 provides           | **Satisfied by this ADR.**                                                                                                                                          |

> **Account identity, 2026-10-04.** Better Auth 1.7.3 (PR #11153) keys an account on
> `(providerId, accountId)` and does not write `issuer`. Since the 1.7.7 bump the credential reads
> match on `providerId`; the `issuer` column and its index stay, retired, pending a cleanup
> migration.

## Alternatives considered

### A: Renew ADR-011 unchanged

**Rejected.** Its central cost premise ("the SDK is irrelevant to auth/RBAC/rate-limit/
audit") does not hold against `@better-auth/mcp`, and it depends on a quarterly schema-diff done by
hand, which a dependency bump replaces.

### B: Adopt `@better-auth/mcp` for auth only; keep the hand-rolled dispatcher

Genuinely tempting, and the narrowest change: it fixes the OAuth conformance problem, keeps
the resolver chain and the internals generator untouched, and leaves the blast radius mostly
on the always-on OAuth half.

**Rejected** because it does not resolve the protocol-version problem. Sovrium would still
own the `2024-11-05` handshake, still hand-roll `mcp-2026-07-28` conformance, and would now
carry the seam between an upstream-issued DPoP-bound token and a hand-rolled dispatcher that
knows nothing about DPoP. It buys the smaller migration at the cost of keeping the exact
liability that made ADR-011 decay.

Worth recording plainly: this is the alternative to fall back to if the resolver-chain
rebuild proves worse than estimated. It is a coherent stopping point, not a straw man.

### C: Adopt the MCP SDK v2 dispatcher; keep hand-rolled bearer validation

**Rejected.** It leaves the 258-LOC bearer path and the hand-served RFC 9728 document in
place — the surfaces with the most conformance risk and the least Sovrium-specific value —
while taking on the entire dispatcher rebuild. Strictly worse than B on cost and strictly
worse than the decision on benefit.

### D: Compose `cimd()` in this change-set

**Taken 2026-12-03 (A1.3).** Originally: **deferred, not rejected.** See the CIMD section: correct direction, wrong moment. Adding a
second client-discovery mechanism while the authorization server, the token format, the
protocol version, and the dispatcher all change at once makes a failure impossible to
localise. Trigger 3 below is what brings it back.

## Revisit triggers

Reopen this decision if any hold. Each is falsifiable; none is a matter of taste.

1. **The role bridge gives a caller a tool their role does not permit.** Any instance of an MCP
   caller seeing a tool their `auth.user.role` does not permit; one occurrence is enough.
2. **`requireMcpAuth`'s local-validation contract changes** — upstream adds a database
   round trip, or removes the ability to wrap it. The D8 predicate is designed around the
   current contract and must be re-derived, not carried forward, if that contract moves.
3. **DCR is removed rather than deprecated** in an MCP spec revision, or upstream drops the
   `allowDynamicClientRegistration` flags. Then `cimd()` stops being deferred work and
   becomes required work.
4. **The rebuilt resolver chain costs more than the surface it replaces.** If the
   registration-time re-expression of the audit-list column projection (2026-08-27) and the internals
   generator exceeds the ~1,420 LOC it replaces, the trade being made here did not exist and
   Alternative B is the correct resting place.
5. **`legacy: "reject"` locks out a target client.** _(Acted on pre-emptively by A1.1, 2026-12-03.)_ Claude Desktop, Cursor, ChatGPT Dev
   Mode, or Continue failing to negotiate `mcp-2026-07-28` re-opens exactly the compatibility
   argument ADR-011 §4 made — the reasoning would be current again rather than historical.
6. **A better-auth major bump breaks the D8 divergence.** The predicate is a deliberate
   deviation and must be re-justified at each bump. A bump that makes it unexpressible is a
   decision point, not a patch.

## Review Date

**2027-02-26** (6 months)

### Review questions

1. Is the better-auth pin still at or above the version `@better-auth/mcp` needs?
2. Do the credential reads still match the account identity the current better-auth writes?
3. Is there a test that proves the role bridge refuses an unrecognised role?
4. Does the internals generator's dual-casing denylist stripping have its own coverage?
5. Did `legacy: "reject"` cost any client?
6. Is D7 done, and did operators get an API-key path before `MCP_TOKEN_*` was removed?
7. Is the D8 predicate still expressible against the current better-auth schema?

## References

- [MCP Server Custom Implementation (ADR-011)](./011-mcp-custom-implementation.md) — superseded by this ADR
- [Better Auth MCP plugin](https://better-auth.com/docs/plugins/mcp)
- [Model Context Protocol specification](https://modelcontextprotocol.io/specification)
- `src/infrastructure/auth/better-auth/plugins/oauth-server.ts` — the plugin being replaced
- `src/infrastructure/auth/better-auth/auth.ts:184` — unconditional wiring (blast radius)
- `src/presentation/api/auth/better-auth-routes.ts` (`setupOauthProtectedResourceRoute`) — hand-served RFC 9728 document
- `src/presentation/api/mcp/auth.ts` — `McpCaller`, role bridge, static tokens
- `src/presentation/api/mcp/routes.ts:289` — the `2024-11-05` pin
- `src/presentation/api/mcp/internals.ts` — registry-driven `_list`/`_read`
- `src/domain/models/process-env/mcp.ts:165` — `MCP_ENABLED` default `false`
- `specs/ai/mcp/server-discovery.spec.ts` — `APP-AI-MCP-DISCOVERY-001`
