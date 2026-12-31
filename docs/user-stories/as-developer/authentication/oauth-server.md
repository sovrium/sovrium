# OAuth-Server-Mode (Sovrium as Identity Provider)

> **Feature Area**: Authentication - OAuth Server Mode
> **Schema**: Better Auth `oauth-provider` plugin wired in `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`
> **E2E Spec**: `specs/authentication/oauth-server.spec.ts`

## US-AUTH-OAUTH-SERVER: Sovrium acts as an OAuth 2.1 / OIDC 1.0 authorization server

**As a** developer building an MCP-callable Sovrium app (or any app whose clients want to authenticate via OAuth instead of cookies/static tokens),
**I want to** turn the platform's Better Auth into an OAuth 2.1 authorization server with Dynamic Client Registration, PKCE-required authorization-code flow, OIDC discovery, UserInfo, token introspection, and revocation,
**so that** MCP clients (Claude Desktop, Claude Code, ChatGPT Dev Mode) — and any other OAuth-capable client — can authenticate users against Sovrium's existing `auth.user` table without me running a separate identity provider.

### How It Works

When `app.auth` is configured (Better Auth mounted), the platform additionally enables Better Auth's `oauth-provider` plugin (`@better-auth/oauth-provider`). The plugin exposes the canonical OAuth 2.1 + OIDC 1.0 endpoint set under `/api/auth/oauth2/*`:

| Endpoint                                  | Spec      | Purpose                                                   |
| ----------------------------------------- | --------- | --------------------------------------------------------- |
| `/.well-known/oauth-authorization-server` | RFC 8414  | Authorization Server Metadata (plugin-served)             |
| `/.well-known/openid-configuration`       | OIDC 1.0  | OpenID Connect Discovery (plugin-served)                  |
| `/.well-known/oauth-protected-resource`   | RFC 9728  | Protected Resource Metadata (Sovrium custom Hono handler) |
| `POST /api/auth/oauth2/register`          | RFC 7591  | Dynamic Client Registration                               |
| `GET  /api/auth/oauth2/authorize`         | OAuth 2.1 | Authorization endpoint (PKCE-S256 required)               |
| `POST /api/auth/oauth2/consent`           | plugin    | User-consent acknowledgement step                         |
| `POST /api/auth/oauth2/continue`          | plugin    | Resume after select-account / postLogin                   |
| `POST /api/auth/oauth2/token`             | OAuth 2.1 | Token endpoint (`authorization_code`, `refresh_token`)    |
| `GET  /api/auth/oauth2/userinfo`          | OIDC §5.3 | OIDC UserInfo (claims for the access token)               |
| `POST /api/auth/oauth2/revoke`            | RFC 7009  | Token revocation                                          |
| `POST /api/auth/oauth2/introspect`        | RFC 7662  | Token introspection                                       |

**Important — path naming**: Better Auth's plugin uses `/oauth2/` (with the digit). MCP clients discover the actual path via `/.well-known/oauth-authorization-server`, so the on-the-wire path is transparent — what matters is that the metadata document is honest about where each endpoint lives.

**PKCE required** (OAuth 2.1 mandate): Every authorization-code flow MUST include a `code_challenge` with `code_challenge_method=S256`. The plugin's Zod schema rejects `plain`.

**OIDC compliance**: The plugin's default scopes include `openid`, which makes the server an OpenID Provider in addition to a plain OAuth 2.1 AS. Clients requesting `openid` receive an `id_token` and can hit the UserInfo endpoint with the granted access token.

**Resource indicators (RFC 8707)**: Clients can pass `resource=https://app.example.com/mcp` to bind the issued access token to a specific resource server. The MCP route validates this binding on every request.

**Issued tokens** are stored in Better Auth's `oauth_*` tables (provided by the plugin's drizzle schema). Each token references the `auth.user.id` of the authenticated user; `auth.user.role` flows through to authorization decisions on the resource server.

**RFC 9728 protected-resource metadata is custom**: The `oauth-provider` plugin ships RFC 8414 + OIDC discovery, but **does NOT** ship `/.well-known/oauth-protected-resource`. Sovrium adds a small Hono handler in `src/presentation/api/auth/better-auth-routes.ts` that serves the RFC 9728 §3 fields (`resource`, `authorization_servers`, `bearer_methods_supported`, `resource_documentation`) so MCP clients can discover the resource-server end of the OAuth dance.

**Application type and loopback redirect URIs**: `application_type` ([OIDC Registration §2](https://openid.net/specs/openid-connect-registration-1_0.html#ClientMetadata)) defaults to `web` when a registration omits it. A `web` client requires `https` redirect URIs on non-loopback hosts, so a desktop / CLI client listening on `http://localhost:PORT` **must** register as `application_type: "native"` — otherwise registration is refused `400 invalid_redirect_uri`. A `native` client may use a claimed `https` URI, an `http` loopback URI on exactly `localhost`, `127.0.0.1`, or `[::1]` on any port, or an authority-free private-use scheme such as `com.example.app:/callback` ([RFC 8252 §7](https://datatracker.ietf.org/doc/html/rfc8252#section-7)). `native` relaxes loopback **only**: cleartext `http` on a routable host stays refused.

The burden is deliberately on the client, not on Sovrium. [MCP 2026-07-28, Client Registration § "Application Type and Redirect URI Constraints"](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration#application-type-and-redirect-uri-constraints) states that "MCP clients **MUST** specify an appropriate `application_type` during Dynamic Client Registration", that native applications "**SHOULD** use `application_type: native`", and that clients "**MUST** be prepared to handle registration failures due to redirect URI constraints". Sovrium therefore does **not** infer the type from the redirect URI, and exposes no schema knob to change the default — see [DEC-088](../../decisions.md). Note that application type is independent of client authentication: a `native` client may still be confidential.

**Introspection requires client authentication**: [RFC 7662 §2.1](https://datatracker.ietf.org/doc/html/rfc7662#section-2.1) requires authorization at the introspection endpoint, so `POST /api/auth/oauth2/introspect` rejects a request carrying only a `client_id` with `401 invalid_client`. A **public** client (`token_endpoint_auth_method: "none"`) consequently cannot introspect at all, even its own valid token. Revocation is deliberately asymmetric — `POST /api/auth/oauth2/revoke` needs only `client_id`, since RFC 7009 lets a public client revoke its own token. A client that must introspect has to register confidentially.

**Why this US is independent of MCP**: Sovrium's OAuth-server capability is useful beyond MCP — any third-party app, browser extension, or mobile client can authenticate against it. MCP is one consumer of it.

### Configuration Example

```yaml
auth:
  strategies:
    - { type: emailAndPassword }
  roles:
    - { name: admin, level: 100 }
    - { name: member, level: 50 }
  # OAuth-server endpoints are auto-mounted when `app.auth` is configured.
  # The plugin is wired by `buildOauthServerPlugin` with sensible defaults
  # (allowDynamicClientRegistration: true, accessTokenExpiresIn: 3600,
  # refreshTokenExpiresIn: 30d). Tunables stay env-var driven; the schema
  # does not yet expose plugin options to keep authoring surface small.
```

A connecting OAuth client registers dynamically:

```http
POST /api/auth/oauth2/register
Content-Type: application/json

{
  "client_name": "claude-desktop",
  "redirect_uris": ["http://localhost:33418/callback"],
  "application_type": "native",
  "token_endpoint_auth_method": "none",
  "grant_types": ["authorization_code", "refresh_token"]
}
```

`application_type` is **required here, not decorative**: it defaults to `web` when omitted, and a `web` client may not use an `http` loopback redirect URI, so omitting it on the body above is refused `400 invalid_redirect_uri`. See "Application type and loopback redirect URIs" above.

The platform issues `client_id` (and optionally `client_secret` for confidential clients); subsequent flows use those credentials with PKCE-S256.

### RFC 8707 resource indicators — what the join table references

`oauth_client_resource` records which clients may request which protected
resources. Upstream's schema (`@better-auth/oauth-provider` → `vendor/better-auth/packages/oauth-provider/src/schema.ts`)
declares both of its columns as references to the **semantic string** columns,
never to the row primary keys:

| column        | references                  | not                 |
| ------------- | --------------------------- | ------------------- |
| `client_id`   | `oauth_client.client_id`    | `oauth_client.id`   |
| `resource_id` | `oauth_resource.identifier` | `oauth_resource.id` |

Its writer honours that. `persistOAuthClientRegistration` generates a
`client_id` string, resolves the request's resources to a list of **identifiers**
(URIs), inserts the pair, and later reads the links back with
`findMany({ where: [{ field: 'clientId', value: clientId }] })` — the string
again. A row primary key never appears in this table.

Two constraints follow for Sovrium's hand-written Drizzle mirror:

1. **`oauth_client.client_id` must be UNIQUE.** Upstream declares it
   `unique: true` and enforces it _through the database_: registration has no
   pre-flight lookup, it inserts and catches the unique-constraint error to
   raise `oauth-client-row-unique`. That collision
   handling depends on it, and a non-unique column cannot be a foreign-key target.
2. **The join table's references must point at `client_id` / `identifier`**, the
   values upstream writes.

**How the criteria hold it.** Sovrium mounts the plugin without `resources` or
`clientRegistrationDefaultResources`, so `resolveClientRegistrationResources`
returns `[]` and a registration never writes a link. The criteria below therefore
write one directly rather than asserting the constraint's declared shape, and
`-SQLITE-001` holds the SQLite mirror to the same contract on its own.

### The Registration Trust Boundary (APP-AUTH-OAUTH-SERVER-020 / -021 / -022)

**Administrators only (APP-AUTH-OAUTH-SERVER-003 / -029).** A session is not enough: dynamic registration is refused to a signed-in member who is not admin-tier, through the plugin's `clientPrivileges` hook on the `create` action, with the same `401` an anonymous caller gets. A client's name is what a consent screen shows a colleague, so choosing it is an administrator's act. No config key reopens it to members: an app that wants self-registering clients (an MCP server reached by desktop assistants) sets `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`, which opens registration to every caller, signed in or not.

`oauthServer` is mounted for every app that configures auth, and registration is authorized in one of
three modes (`vendor/better-auth/packages/oauth-provider/src/register.ts`): session-backed,
initial-access-token-backed, or open.

**The contract, four clauses:**

1. Session-backed registration is always available (`-003`).
2. Anonymous registration is **off by default** (`-020`) — a `401` with an RFC 6750
   §3.1 `WWW-Authenticate: Bearer` challenge.
3. An operator env var, `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true`,
   re-opens it (`-021`). This is env and not schema by the DEC-022 split rule:
   whether an instance accepts headless self-registration is an operator posture,
   not something an app author declares.
4. Whenever open, `/register` is per-IP rate-limited on the same sliding window as
   sign-up (`-022`). The DoS half is independent of the auth half.

**Why 401 and not the usual 404.** The anti-enumeration rule (`404`, never `403`)
governs object access, where a status code would confirm that a specific id exists.
`/api/auth/oauth2/register` is advertised by the RFC 8414 metadata document as
`registration_endpoint`, so its existence is public by design and there is nothing
to enumerate. `401` also matches the sibling contract already shipped in
`ai/rag-routes.ts`, whose `authorizeRebuild` answers `401` for "no session".

### What the Consent Page Must Say

`-019` asserts that the page names the client's **registered redirect origin** — which
the client cannot choose freely at consent time, because it is where the browser will
actually be sent — and that a dynamically registered client is marked **unverified**.
A page that renders a bare self-asserted `client_name` fails the spec. `-020` keeps
anonymous registration closed by default, so the two protections stand together.

### The Consent Screen's Buttons and the Signed-Out Way Back (-023…-027)

Decision: DEC-415.
`-019` proves the consent page renders; `-023` and `-024` prove its buttons work. The answer of
`POST /api/auth/oauth2/consent` is `{ redirect: true, url }` for both accept and deny, and
`specs/fixtures/oauth.ts` POSTs that API itself, so the two criteria drive
the page as a person does: open the authorize URL, land on the screen, click.

A consent decision needs a signed-in user. A signed-out visitor (session expired
between authorize and the click, or the link opened in another browser) is
sent to sign in and brought back:

- `GET /oauth/consent` without a session redirects to `/login?callbackURL=<the consent
path and query>` **before** looking the client up, so a signed-out visitor sees the
  same redirect for a known and an unknown `client_id` — the page is not an oracle for
  which clients exist (`-025`).
- The redirect target is fixed to the engine's own `/login` on this origin, and the
  `callbackURL` is the request's own path and query, never a host taken from a
  forwarded header and never a `callbackURL` parameter carried in the consent query
  (`-026`). The login page receives exactly one `callbackURL`.
- When the session ends while the screen is open, a `401` from the consent API sends
  the browser to the same `/login?callbackURL=…` instead of a retry message that can
  never succeed (`-027`).

**Out of scope, noted:** whether the app's own sign-in page honours `callbackURL` on
the way back is the sign-in form's contract, not the consent page's.

### Clients That Identify Themselves by a Metadata Document (-032…-040)

Claude, and most MCP clients after it, identifies itself with an `https` URL as its `client_id`: the app fetches the JSON document at that URL (a Client ID Metadata Document) and reads the client's name and redirect URIs from it. No registration call and no API key are involved, which is what lets a person paste an app's `/mcp` URL into Claude, sign in and allow.

- **When.** Whenever MCP is on, with no schema key and no environment variable. Both discovery documents then advertise `client_id_metadata_document_supported: true` and `none` among the token endpoint's methods; Claude uses a metadata document only when it sees both. With MCP off, neither is advertised. Anonymous registration stays off.
- **Which documents.** The MCP `2026-07-28` profile: the document must name its own URL as `client_id`, carry a `client_name` and `redirect_uris`, and use `none` at the token endpoint. Claude's published document (one fixed `https` callback, plus a `jwt-bearer` grant it does not need here) is accepted as published. A native client's document listing `http://localhost/callback` and `http://127.0.0.1/callback` is matched on any port. A document is stored as one client row, reused for every person who connects with it.
- **Refusals.** A document naming another `client_id`, an answer that is not JSON or is far larger than a document needs, a redirect, or a host nobody answers at: each is `400 invalid_client`, never a hop to the client's redirect URI (it is not verified yet), and none names an address, a system error code or a stack. A redirect URI the document does not list is refused one step earlier, by the sign-in library itself: the browser lands on its error page with `error=invalid_redirect`, before any consent screen, and never at the unlisted address.
- **The fetch is the anonymous kind.** Anyone can name a URL. So the fetch resolves the host once, pins the address, refuses redirects and gives up after a timeout, and it refuses a private or special-use address even when the operator turned on `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`; only a host and port listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` may be private (`API-SECURITY-OUTBOUND-SSRF-038`).
- **Discovery is exact (-033).** The issuer is `<origin>/api/auth`, so a client may build `/.well-known/oauth-authorization-server/api/auth`, `/.well-known/openid-configuration/api/auth` or `/api/auth/.well-known/openid-configuration`; each serves the same document as the root addresses, with that `issuer`.

**Limits and the walk-through on SQLite.** The budget for strangers' metadata-document clients, the 24-hour stand-in and the nightly sweep (-045…-048) are `US-AUTH-OAUTH-SERVER-METADATA-DOCUMENT-LIMITS` (`oauth-server/metadata-document-limits.md`); the consent screen walked on SQLite and held to the tools' reach (-049…-051) is `US-AUTH-OAUTH-SERVER-CONSENT-SCREEN` (`oauth-server/consent-screen.md`). This story is at its 50-criterion ceiling.

**Harness note.** -034 to -039 need an `https` host the spawned server reaches and trusts: `startMetadataDocumentHost` (`specs/fixtures/metadata-document-host.ts`) serves one. -040 needs no certificate (nobody answers), and the SSRF case needs only a connection counter.

### An Honest Consent Screen (-041…-044)

- **Never "Verified".** A metadata document proves that its host serves it, nothing more. Such a client shows "Identified by" the host of its client id; a registered client keeps showing its registered redirect origins, marked unverified.
- **Who and what.** The screen names the signed-in account and its role, and says that the client will be able to read and change what that account can, through the app's AI tools, on every table this account can use and every manual automation it may start, naming them (DEC-1741: no AI-specific key narrows the list). With no such table it still says the client acts through the AI tools, naming none; an empty scope list never reads as "no access". With MCP off there are no AI tools, so the screen names the account and its role and claims no reach at all.
- **A local client is flagged** when every redirect URI is on this computer: any program on the device can claim to be it.
- **The app's language.** The screen follows `languages.default` (English and French built in); its strings live in the engine's interface vocabulary under `oauthConsent.*`, so an author rewords one as `sovrium.oauthConsent.<key>`.

### One Organisation per Connection

In an app declaring `auth.organizations`, a connected client works in one organisation, chosen on the consent screen. The criteria (-083 to -086) are with the screen, in [The Consent Screen](./oauth-server/consent-screen.md).

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                 | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTH-OAUTH-SERVER-001                | When `app.auth` is configured, `GET /.well-known/oauth-authorization-server` returns a valid RFC 8414 metadata document with `S256` advertised                                                                                                                                                                                            | ✅     |
| APP-AUTH-OAUTH-SERVER-002                | The metadata document advertises `authorization_endpoint`, `token_endpoint`, `registration_endpoint` URIs on the same host as `issuer`                                                                                                                                                                                                    | ✅     |
| APP-AUTH-OAUTH-SERVER-003                | A signed-in administrator may register a client dynamically (RFC 7591) and receives a `client_id` (and a `client_secret` only for confidential clients)                                                                                                                                                                                   | ✅     |
| APP-AUTH-OAUTH-SERVER-004                | `GET /api/auth/oauth2/authorize` without a `code_challenge` returns `error=invalid_request` (PKCE required by OAuth 2.1)                                                                                                                                                                                                                  | ✅     |
| APP-AUTH-OAUTH-SERVER-005                | `GET /api/auth/oauth2/authorize` with `code_challenge_method=plain` returns `error=invalid_request` (S256 only)                                                                                                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-006                | The full PKCE-S256 authorization-code flow exchanges a code for an access token at `/api/auth/oauth2/token` (with `id_token` if `openid` scope)                                                                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-007                | Introspecting an issued access token (RFC 7662) returns `active=true` with `sub` matching `auth.user.id` and `client_id` echoed                                                                                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-008                | `POST /api/auth/oauth2/revoke` (RFC 7009) revokes an access token; subsequent introspection returns `active=false`                                                                                                                                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-009                | When `app.auth` is NOT configured, OAuth-server endpoints return 404 (plugin not mounted)                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTH-OAUTH-SERVER-010                | `GET /.well-known/openid-configuration` returns the OIDC 1.0 discovery doc with `userinfo_endpoint` populated                                                                                                                                                                                                                             | ✅     |
| APP-AUTH-OAUTH-SERVER-011                | `GET /api/auth/oauth2/userinfo` returns OIDC claims (`sub`, `email`, `name`) for a bearer issued with `openid email profile` scope                                                                                                                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-012                | `GET /.well-known/oauth-protected-resource` returns RFC 9728 §3 metadata (`resource`, `authorization_servers`, `bearer_methods_supported`)                                                                                                                                                                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-013                | Registering an `http` loopback redirect URI with `application_type: "native"` returns a `client_id`                                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-014                | The byte-identical registration body sent as `application_type: "web"` is refused `400 invalid_redirect_uri`: the negative control that makes -013 a statement about the native path rather than a permissive server                                                                                                                      | ✅     |
| APP-AUTH-OAUTH-SERVER-015                | `application_type: "native"` does NOT permit a routable-host `http` redirect URI; it relaxes loopback only (RFC 8252 §7)                                                                                                                                                                                                                  | ✅     |
| APP-AUTH-OAUTH-SERVER-016                | A public client (`token_endpoint_auth_method: "none"`) holding a genuinely valid access token is still refused `401 invalid_client` at `/api/auth/oauth2/introspect` (RFC 7662 §2.1: refused for credentials, not token validity)                                                                                                         | ✅     |
| APP-AUTH-OAUTH-SERVER-017                | `POST /api/auth/oauth2/revoke` answers `400 unsupported_token_type` for a resource-bound access token, because naming a `resource` mints a self-contained signed JWT, which has no stored row to delete (RFC 7009 §2.2.1)                                                                                                                 | ✅     |
| APP-AUTH-OAUTH-SERVER-018                | Ending the user's session deactivates a resource-bound access token minted from it: introspection reports `active: true` before sign-out and `active: false` after (OIDC back-channel logout)                                                                                                                                             | ✅     |
| APP-AUTH-OAUTH-SERVER-019                | The configured consent page (`consentPage: '/oauth/consent'`) renders instead of 404ing, names the client's REGISTERED redirect origin, and marks a dynamically registered client as unverified                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-020                | An anonymous `POST /api/auth/oauth2/register` is refused `401` with a `WWW-Authenticate: Bearer` challenge by default, while the byte-identical body succeeds for a signed-in user                                                                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-021                | Setting `SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true` re-opens anonymous registration for headless MCP deployments; the opt-in is the only difference from -020                                                                                                                                                                      | ✅     |
| APP-AUTH-OAUTH-SERVER-022                | When open registration is enabled, `/api/auth/oauth2/register` is per-IP rate-limited on the same 20-per-60s sliding window as `/api/auth/sign-up/email`, returning `429` once the window closes                                                                                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-023                | Clicking Allow on the consent page sends the browser to the client's redirect URI carrying an authorization code and the `state` the client sent, with no error                                                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-024                | Clicking Deny on the consent page sends the browser to the client's redirect URI carrying `error=access_denied` and the original `state`, and no code                                                                                                                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-025                | A signed-out visitor to the consent page is redirected to `/login` with a `callbackURL` back to that exact consent URL, and an unknown client gets the very same redirect, so the page reveals nothing about which clients exist                                                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-026                | The signed-out redirect never leaves the app's origin: forwarded host headers are ignored, and a `callbackURL` placed in the consent link is carried inside the consent URL rather than becoming the sign-in page's destination                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-027                | When the session ends while the consent screen is open, clicking Allow sends the browser to `/login` with a `callbackURL` back to the consent screen instead of showing an error                                                                                                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-028                | A signed-out visitor sent from the consent page to `/login` signs in there and lands back on that exact consent screen, ahead of the sign-in form's own destination; a `callbackURL` naming another origin is ignored                                                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-029                | A signed-in member who is not an administrator is refused dynamic client registration with `401`, as an anonymous caller is, and no client is written                                                                                                                                                                                     | ✅     |
| APP-AUTH-OAUTH-SERVER-030                | While an account is banned, `GET /api/auth/oauth2/userinfo` refuses its access token with `401` and names nobody, even while the account's sessions are still alive. The same token is served again once the ban is lifted                                                                                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-031                | With sign-in on and MCP off, a `BASE_URL` on plain `http` at a host that is not loopback stops the server from starting. The message names `BASE_URL` and `https`, and says `SOVRIUM_ALLOW_INSECURE` does not lift the refusal. An `https` `BASE_URL`, and an `http` one on a loopback host, start                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-032                | With MCP on, both authorization-server discovery documents advertise `client_id_metadata_document_supported: true` and `none` among the token endpoint's methods; with MCP off, neither is advertised and client registration is unchanged                                                                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-033                | Every address a client may build for the issuer `<origin>/api/auth` (RFC 8414 path insertion, OpenID path insertion and appending, and the root addresses) answers the same metadata, whose `issuer` is the first authorization server the protected-resource document names                                                              | ✅     |
| APP-AUTH-OAUTH-SERVER-034                | A client identified by the URL of its metadata document, in Claude's published shape, takes a signed-in person through consent to an access token and a refresh token with no registration call, and is stored as one public client                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-035                | A native client whose document lists `http://localhost/callback` and `http://127.0.0.1/callback` receives a code on whatever port it listens, under both host forms                                                                                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-036                | A metadata document naming another `client_id` than its own address is refused `400 invalid_client`, and the person is never sent to the redirect it lists                                                                                                                                                                                | ✅     |
| APP-AUTH-OAUTH-SERVER-037                | A redirect URI the metadata document does not list is refused before any consent screen: the browser lands on the sign-in error page with `error=invalid_redirect`, and no code is ever sent there                                                                                                                                        | ✅     |
| APP-AUTH-OAUTH-SERVER-038                | A metadata document that is not JSON, or far larger than a document needs to be, is refused `400 invalid_client`                                                                                                                                                                                                                          | ✅     |
| APP-AUTH-OAUTH-SERVER-039                | A metadata address that answers with a redirect is refused, and the address it points to is never fetched                                                                                                                                                                                                                                 | ✅     |
| APP-AUTH-OAUTH-SERVER-040                | A metadata address nobody answers at is refused `400 invalid_client`, naming no address, system error code or stack                                                                                                                                                                                                                       | ✅     |
| APP-AUTH-OAUTH-SERVER-041                | The consent screen never says "Verified": a client identified by a metadata document shows "Identified by" the host of its client id, and a registered client still shows its registered redirect origin, marked unverified                                                                                                               | ✅     |
| APP-AUTH-OAUTH-SERVER-042                | The consent screen names the signed-in account and its role, and says the client will act as that account through the app's AI tools on the tables the account can use, naming them and no other; with no such table it names none and never reads as no access, and with MCP off it names the account and role but no reach and no table | ✅     |
| APP-AUTH-OAUTH-SERVER-043                | A client whose every redirect is on this computer gets a warning that any program on the device can claim to be it; a client with an `https` redirect gets none                                                                                                                                                                           | ✅     |
| APP-AUTH-OAUTH-SERVER-044                | The consent screen is rendered in the app's default language, French built in, and an author rewords it under `sovrium.oauthConsent.<key>`                                                                                                                                                                                                | ✅     |
| APP-AUTH-OAUTH-TOKEN-EXCHANGE-SQLITE-001 | The full PKCE-S256 `/token` round-trip (register client → authorize → exchange code) succeeds under the SQLite engine, which locks the Better Auth org-plugin adapter's SQLite branch for `oauthClients` / `oauthAccessTokens` (`api/mcp/auth.ts:10,161-173` + `better-auth-routes.ts:17,436,451`)                                        | ✅     |
| APP-AUTH-OAUTH-RESOURCE-LINK-001         | A client-resource link written with upstream's own values (the `client_id` STRING and the resource `identifier` URI) is accepted and readable by `client_id`, the lookup the plugin uses to test whether a client is already linked                                                                                                       | ✅     |
| APP-AUTH-OAUTH-RESOURCE-LINK-002         | The join table refuses a row primary key in place of the `client_id` or the resource identifier, probed one column at a time with the other half held valid, while the same statement with both halves valid is accepted                                                                                                                  | ✅     |
| APP-AUTH-OAUTH-RESOURCE-LINK-003         | `ON DELETE CASCADE` reaches the link row through the semantic columns: deleting a client by `client_id` or a resource by `identifier` removes exactly its own links and leaves unrelated links standing                                                                                                                                   | ✅     |
| APP-AUTH-OAUTH-RESOURCE-LINK-004         | `oauth_client.client_id` is unique, so a duplicate registration is refused by the database. This is the constraint upstream's `oauth-client-row-unique` collision handling depends on, and the prerequisite for -001's foreign key                                                                                                        | ✅     |
| APP-AUTH-OAUTH-RESOURCE-LINK-SQLITE-001  | The same link contract holds on SQLite                                                                                                                                                                                                                                                                                                    | ✅     |

### E2E Spec File

- `specs/authentication/oauth-server.spec.ts`

### Implementation References

- **Client ID Metadata Documents**: the `@better-auth/cimd` plugin (vendored source `vendor/better-auth/packages/cimd/src/`), wired after `mcp({...})` in `src/infrastructure/auth/better-auth/plugins/oauth-server.ts` when MCP is on, its fetcher an adapter over the outbound guard in `src/infrastructure/egress/` (`judgeHost`, `pinnedRequest`, `withFetchTimeout`)
- **Consent screen**: `src/presentation/render/page/oauth-consent-document.ts` (document) and `src/presentation/api/auth/oauth-consent-routes.ts` (route, `isAttested`)
- **Root discovery addresses**: `src/presentation/api/auth/auth-intercept-routes.ts`
- **Better Auth `oauth-provider` plugin wrapper**: `src/infrastructure/auth/better-auth/plugins/oauth-server.ts`
- **OAuth resource tables (Postgres)**: `src/infrastructure/auth/better-auth/schema-oauth-resource-tables.ts`
- **OAuth resource tables (SQLite mirror)**: `src/infrastructure/database/drizzle/schema-sqlite/auth-oauth-resource-tables.ts`
- **`oauth_client` table**: `src/infrastructure/auth/better-auth/schema-tables.ts` (`oauthClients`)
- **Upstream reference declarations**: `node_modules/@better-auth/oauth-provider/dist/authorize-*.mjs` → `//#region src/schema.ts` (`oauthClient.clientId` `unique: true`; `oauthClientResource.{clientId,resourceId}` references)
- **RFC 9728 protected-resource handler**: `src/presentation/api/auth/better-auth-routes.ts` (`setupOauthProtectedResourceRoute`)
- **Plugin docs**: https://better-auth.com/docs/plugins/oauth-provider
- **MCP Spec — Authorization**: https://spec.modelcontextprotocol.io/specification/basic/authorization/
- **RFC 7591** (Dynamic Client Registration), **RFC 8414** (AS Metadata), **RFC 7009** (Token Revocation), **RFC 7662** (Token Introspection), **RFC 8707** (Resource Indicators), **RFC 9728** (Protected Resource Metadata), **OIDC Core 1.0** + **OIDC Discovery 1.0**
- **OAuth 2.1 Draft**: https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/
- **Consumer**: `US-AI-MCP-SERVER-AUTH-OAUTH` (`docs/user-stories/as-developer/ai/mcp/server-auth-oauth.md`)
- **Test fixture**: `specs/fixtures/oauth.ts` (`oauthClient` — RFC 7591 register, PKCE-S256 authorize, code exchange, RFC 7009 revoke, RFC 7662 introspect, OIDC UserInfo)
