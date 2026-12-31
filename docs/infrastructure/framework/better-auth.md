# Better Auth - Authentication Library

## Overview

**Package**: `better-auth`
**Version**: 1.7.31 (exact pin — see below)
**Purpose**: Framework-agnostic authentication and authorization library for TypeScript
**Full Reference**: https://better-auth.com/llms.txt

## Vendored Upstream Source

Every declared better-auth package is pinned **exactly**: `better-auth` and each
`@better-auth/*` entry reads `1.7.31` with no caret, and an `overrides` entry pins the
transitive `@better-auth/core` to `1.7.31` as well. `bun.lock` holds exactly one copy of
each.

**Do not recall that list — read it: `grep 'better-auth' package.json`.** The set grows
as upstream splits plugins out of the core package, so a hand-maintained enumeration goes
stale silently. This paragraph named four packages and omitted `@better-auth/mcp` from
the moment MCP authentication moved onto Better Auth's own provider; the pin invariant
was still right, the list simply was not.

**A caret is not a hold.** `^1.7.31` means `>=1.7.31 <2.0.0`, so it will silently resolve
`1.8.x` the day upstream ships it. That is not hypothetical: it is precisely how the 1.7
bump first reached the lockfile, months before anyone decided to take it. Widening any of
these back to a range re-opens that door. The `@better-auth/core` override is load-bearing
for a subtler reason: the adapter packages declare `@better-auth/core` as a **peer** with a
caret range, so without the override the resolver hoists a newer `core` to satisfy them
while `better-auth` keeps its own exact nested copy — two copies of `core` in one process.

**`@better-auth/core` is not the only package that needs an override, and the second one
was found the hard way.** `@better-auth/mcp` declares `@better-auth/oauth-provider` as a
plain caret **dependency** (`^1.7.x`), not a peer. So the day upstream publishes a newer
patch of the OAuth provider, a routine `bun update` resolves that caret forward and nests
a second copy under `@better-auth/mcp/node_modules/` — beside the exact top-level pin,
inside the same process — while every version number in `package.json` still reads
correctly. This is the `core` hazard one level down, and it is invisible to `grep`
on the manifest: only the lockfile shows it. `overrides` therefore pins
`@better-auth/oauth-provider` as well. **Check the invariant on the lockfile, not the
manifest**, after any dependency operation that touches this set:

```bash
grep -oE '"(better-auth|@better-auth/[a-z-]+)@[^"]+"' bun.lock | sort | uniq -c
```

Every `@better-auth/*` line must show a count of `1`. (`@better-auth/utils` is a shared utility, not a duplicated runtime: it carried two entries,
`0.4.2` and `0.5.0`, until 1.7.8 aligned every official package on `^0.4.2 || ^0.5.0`, and
carried two again at 1.7.14: `0.5.1` at the top level and `0.5.0` nested under `better-call`
1.4.4, beside `@better-fetch/fetch` `1.3.3` and a nested `1.3.2`. At 1.7.28, with `better-call`
1.4.6, both collapsed to one entry each, `0.5.1` and `1.3.3`. At 1.7.31 `@better-auth/utils` is
back to two, `0.5.3` at the top level and `0.5.1` nested under `better-call`. A second entry there
is not a hazard on its own.)

`bun run vendor:fetch --only better-auth` brings the **whole** `better-auth/better-auth` monorepo, at the `v<version>`
tag of the version installed, into `vendor/better-auth/`: a gitignored, read-only copy ([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)).

> **A better-auth version change is not server-only — it moves the client bundle.**
> `src/presentation/islands/runtime/auth-client.ts` imports `better-auth/client`, so the
> library is bundled into `dist/client-bundle.js` and the island chunks. Changing the
> version changes those chunks' content hashes, which makes
> `src/infrastructure/assets/embedded-runtime-assets.generated.ts` stale and fails the
> `Generated Assets Drift` gate. Regenerate and commit it in the same change-set:
> `bun run scripts/build/build-runtime-assets.ts && bun run scripts/build/generate-embedded-runtime-assets.ts`.

**Every package of the monorepo is in it**, `@better-auth/oauth-provider` included — `api-key`, `mcp`,
`sso`, `passkey`, the adapters, and the rest. Read the OAuth provider's source, tests included, at
`vendor/better-auth/packages/oauth-provider/src/` when an OAuth behaviour is unclear; it owns the
riskiest part of the 1.7 delta. The npm packages ship no source, so this copy is the only place to
read it: an agent once told the source could not be read guessed, and the source reversed its fix.

- **This document is authoritative** for Sovrium's usage rules (factory pattern,
  Effect Layer integration, schema isolation, rate-limiting architecture).
- **The upstream source is for implementation detail only** — checking real plugin
  and adapter internals when behavior is unclear.
- A `better-auth` bump records the new tag in the same commit
  (see `@docs/infrastructure/dependency-bump-checklist.md`); `Vendored Snapshot Drift` fails otherwise.
- **Every bump re-checks the identity-stamp triggers**
  ([ADR-070](../../architecture/decisions/070-read-set-cache-and-identity-stamp.md) D8). Sovrium
  puts triggers on tables Better Auth owns (`auth.user`, `auth.team`, `auth.team_member`, and
  `DELETE` on `auth.session`) so that any change to who a caller is moves one stamp row. Before
  the bump lands, diff the upstream schema and migrations for a renamed or dropped table or column
  among those, and for a new table the authorisation evaluator starts reading; carry any change
  into the trigger migration and the trigger list in the same commit. The coverage unit test and
  the stamp migration test fail when a covered table stops moving the stamp.

## Sovrium-Specific Configuration

### File Structure

```
src/infrastructure/auth/better-auth/
├── auth.ts              # Factory: createAuthInstance(authConfig?)
├── auth-service.ts      # The `Auth` Effect tag + NoAuthLayer — loads NO better-auth
├── server-runtime.ts    # The lazy boundary: the one module the server imports dynamically
├── layer.ts             # createAuthLayer(authConfig?) (re-exports the tag)
├── schema.ts            # Postgres re-exports (pgSchema('auth'))
├── schema-tables.ts     # Postgres table definitions
├── schema-oauth-resource-tables.ts # OAuth resource/client-resource tables (1.7)
├── schema-relations.ts  # Postgres Drizzle relations
├── mcp-resource-server.ts # `mcpResourceIdentifier()` — the RFC 8707 resource `mcp()` binds tokens to
├── admin-role-guards.ts # `before` hooks: assignable roles, last-admin, impersonation
├── jwks-rekey.ts        # Regenerates unreadable JWT signing keys at boot
├── email-handlers.ts    # Email handler factory with variable substitution
├── invitation-queries.ts# Organization-plugin invitation queries
├── org-team-seeder.ts   # Org/team bootstrap helper
├── index.ts             # Exports: Auth, AuthError (NOT createAuthLayer — see below)
└── plugins/
    ├── admin.ts         # Admin plugin (always enabled when auth configured)
    ├── api-key.ts       # Self-service API keys (conditional — `auth.apiKeys`)
    ├── two-factor.ts    # Two-factor plugin (conditional)
    ├── magic-link.ts    # Magic link plugin (conditional)
    ├── email-otp.ts     # Email-OTP plugin (conditional)
    ├── organization.ts  # Organization plugin (conditional)
    └── oauth-server.ts  # OAuth server plugin (conditional)
```

A parallel SQLite schema lives at `src/infrastructure/database/drizzle/schema-sqlite.ts` (auth tables flat
in the single SQLite database — no `pgSchema('auth')`).

### The package is loaded LAZILY — never import it statically from outside this directory

A server whose config declares no `auth:` block does not load `better-auth` at
all. That is worth roughly 145 ms of a ~770 ms cold boot, and it matters because
most apps have no auth: the full auth subgraph is 328 package modules and costs
~316 ms to import in isolation.

Three rules follow, and breaking any one of them silently restores the eager
load for every app:

- **The `Auth` Effect tag lives in `auth-service.ts`**, not in `layer.ts`.
  `auth-service.ts` names the package only through `import type`, so referencing
  the tag costs nothing. `layer.ts` holds `createAuthLayer`, which builds a real
  instance and therefore drags the package in — import the tag from
  `auth-service`, and reach `layer.ts` only behind an `app.auth` check.
- **`server-runtime.ts` is the single lazy boundary for the server.** It is the
  only module outside this directory that names the package as a value.
  `createHonoApp` loads it with one `await import(...)` guarded by `app.auth` —
  at BOOT, before the listener binds, so no request ever pays an import. Route
  setup receives the auth instance as a PARAMETER; `api-routes.ts`,
  `openapi-routes.ts`, `auth-routes.ts`, `mcp/auth.ts` and `server.ts` all use
  `import type` for it.
- **Neither barrel re-exports `createAuthLayer`.** `index.ts` here and
  `src/infrastructure/auth/index.ts` export only `Auth` and `AuthError`; a
  re-export of the factory would pull the package into every importer,
  the app layer included.

An app with no auth gets `NoAuthLayer` (`auth-service.ts`) — a stub whose
session methods fail with the ordinary `AuthError`. It exists because
`startServer` declares `Auth` in its requirements, so omitting the service would
make `createAppLayer`'s type depend on the config; every `yield* Auth` already
sits behind an `app.auth` check, so the stub is unreachable in practice.

The invariant is pinned by a child-process probe in
`src/infrastructure/layers/app-layer.test.ts`, which counts loaded package
modules after a real no-auth boot and asserts zero.

### Environment Variables

| Variable                   | Purpose             | Note                         |
| -------------------------- | ------------------- | ---------------------------- |
| `AUTH_SECRET`              | Encryption secret   | NOT `BETTER_AUTH_SECRET`     |
| `BASE_URL`                 | Base URL of app     | NOT `BETTER_AUTH_URL`        |
| `{PROVIDER}_CLIENT_ID`     | OAuth client ID     | e.g., `GOOGLE_CLIENT_ID`     |
| `{PROVIDER}_CLIENT_SECRET` | OAuth client secret | e.g., `GOOGLE_CLIENT_SECRET` |

### Factory Pattern

Sovrium uses a factory function instead of a static singleton:

```typescript
// src/infrastructure/auth/better-auth/auth.ts
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'

export function createAuthInstance(authConfig?: Auth) {
  return betterAuth({
    secret: process.env.AUTH_SECRET,
    baseURL: process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`,
    database: drizzleAdapter(db, {
      provider: 'pg',
      usePlural: false, // CRITICAL: GitHub #5879 fix
      schema: drizzleSchema, // Model names as keys, NOT table names
    }),
    emailAndPassword: buildEmailAndPasswordConfig(authConfig, handlers),
    socialProviders: buildSocialProviders(authConfig),
    plugins: buildAuthPlugins(handlers, authConfig),
    rateLimit: buildRateLimitConfig(),
    hooks: buildAuthHooks(),
    // ...
  })
}

// Default instance for OpenAPI schema generation only
export const auth = createAuthInstance()
```

### Effect Layer Integration

Auth is exposed as an Effect Context service for dependency injection:

```typescript
// src/infrastructure/auth/better-auth/layer.ts
export class Auth extends Context.Tag('Auth')<
  Auth,
  {
    readonly api: ReturnType<typeof createAuthInstance>['api']
    readonly handler: ReturnType<typeof createAuthInstance>['handler']
    readonly getSession: (headers: Headers) => Effect.Effect<Session | null, AuthError>
    readonly requireSession: (headers: Headers) => Effect.Effect<Session, AuthError>
  }
>() {}

// Factory: creates Layer with app-specific auth configuration
export const createAuthLayer = (authConfig?: AuthConfig): Layer.Layer<Auth> => {
  const authInstance = createAuthInstance(authConfig)
  return Layer.succeed(Auth, Auth.of({/* ... */}))
}
```

> `AuthLive` (the no-arg default Layer) was removed — always call
> `createAuthLayer(app.auth)` so the auth config from the active schema is used.

**Usage in Application Layer**:

```typescript
const protectedProgram = Effect.gen(function* () {
  const authService = yield* Auth
  const session = yield* authService.requireSession(headers)
  return { userId: session.user.id, email: session.user.email }
})
```

### PostgreSQL Schema Isolation

All auth tables live in a dedicated `auth` PostgreSQL schema (not `public`):

```typescript
// src/infrastructure/auth/better-auth/schema.ts
import { pgSchema } from 'drizzle-orm/pg-core'

export const authSchema = pgSchema('auth')

export const users = authSchema.table('user', {/* ... */})
export const sessions = authSchema.table('session', {/* ... */})
export const accounts = authSchema.table('account', {/* ... */})
export const verifications = authSchema.table('verification', {/* ... */})
export const twoFactors = authSchema.table('two_factor', {/* ... */})
```

**Why**: Prevents conflicts when Sovrium users create their own tables in `public` schema.

### Drizzle Adapter Configuration (dialect-aware)

The provider and schema map are selected at runtime based on the active dialect
resolved by `parseDatabaseDialectConfig()`. Both dialects use **model names** as
schema keys (not table names) — required to work around
[GitHub #5879](https://github.com/better-auth/better-auth/issues/5879).

```typescript
// Postgres
isPgDialect
  ? drizzleAdapter(db, { provider: 'pg', usePlural: false, schema: drizzleSchemaPg })
  : // SQLite (zero-config default)
    drizzleAdapter(db, { provider: 'sqlite', usePlural: false, schema: drizzleSchemaSqlite })
```

Both schema maps use the same model-name keys (`user`, `session`, `account`,
`verification`, `twoFactor`, …). `usePlural: false` is mandatory on both —
Better Auth expects singular model names.

### Rate Limiting Architecture

Better Auth's native rate limiting is **disabled** due to upstream bugs (GitHub #392, #1891, #2153).

Instead, custom Hono middleware handles rate limiting. The limits live in
`src/presentation/api/auth/auth-route-utils.ts`; `auth-routes.ts`
applies them.

| Endpoint                           | Limit       | Window                             | 429 `Retry-After` |
| ---------------------------------- | ----------- | ---------------------------------- | ----------------- |
| `/api/auth/sign-in/email`          | 20 attempts | 60 s (`RATE_LIMIT_WINDOW_SECONDS`) | yes               |
| `/api/auth/sign-up/email`          | 20 attempts | 60 s (`RATE_LIMIT_WINDOW_SECONDS`) | yes               |
| `/api/auth/request-password-reset` | 10 attempts | 60 s (`RATE_LIMIT_WINDOW_SECONDS`) | yes               |
| `/api/auth/admin/*`                | 10 requests | **1 s**, sliding (per-IP)          | **none**          |

**The admin row's missing `Retry-After` is preserved deliberately, not an
oversight.** All four 429s are built by `rateLimitedResponse`
(`src/presentation/api/runtime/rate-limit-response.ts`) — the single 429 envelope
builder, so there is a name to point at when the rule is "do not invent a second
one". The three auth endpoints pass a `retryAfterSeconds`
(`auth-routes.ts:244`); the admin limiter omits it (`auth-routes.ts:204`), and
the envelope emits no header when it is absent rather than inventing a value.
That endpoint has never sent one, so adding it is a behaviour change needing its
own spec, not a refactor. A verbatim copy of the envelope still exists —
`.../command-search/command-search-rate-limit.ts` — pending the
validator/error-adapter sweep; the MCP limiter keeps its own builder by design
(JSON-RPC `-32603` + `X-RateLimit-*`).

> **These numbers were 5 / 5 / 3 in this document and are 20 / 20 / 10 in the
> code.** The prose was never updated when the caps were raised, and the same
> stale table reached the published operator docs. Read the caps off
> `auth-route-utils.ts`, not off a table — and if you change them, change the
> manual in the same change-set.

Two window scales, deliberately: the three auth endpoints use an env-overridable
**60-second** window (`RATE_LIMIT_WINDOW_SECONDS`, default `60`), while the admin
limiter uses a fixed **1-second** window to match dashboard polling cadence. They
differ by 60x by design. A "consolidation" onto one window would silently weaken
admin from 10 req/s to 10 req/min — a security regression, which is why
`auth-route-utils.ts` says so at the top of the file.

**Consequence for long `@regression` specs**: the admin limiter is 10 requests per
sliding second. A regression that drives many admin calls in a tight loop will
429 on its own traffic.

**`POST /api/auth/oauth2/register` carries no limiter at all.** That is the DoS
half of DEC-092; `APP-AUTH-OAUTH-SERVER-022` pins the fix.

### Custom Auth Hooks

Custom `before` hooks via `createAuthMiddleware`:

1. **Admin createUser password validation** (Better Auth #4651 workaround):
   - Validates password length (min 8, max 128) on `/admin/create-user`
   - Admin plugin doesn't respect `emailAndPassword` validation settings
2. **Admin role guards** (`admin-role-guards.ts`) — Better Auth owns the write to
   `user.role`, so the `before` hook is the only interception point:
   - **400** on `/admin/set-role`, `/admin/create-user`, `/admin/update-user` when the
     role is not assignable for the app (built-ins ∪ admin-tier names ∪ `auth.roles[]`).
     Better Auth itself stores any string verbatim.
   - **409** when a role change would remove the last non-banned admin.
   - **403** on `/admin/impersonate-user` for an admin-tier target — upstream only
     protects the roles in `adminRoles`, which is pinned to `['admin']`.

**These hooks also run for server-side calls.** `auth.api.*` dispatches through the same endpoint hooks
as an HTTP request, so a write one of our `before` hooks refuses to clients is refused to the engine
too. For such a write use Better Auth's internal adapter,
`(await auth.$context).internalAdapter.updateUser(…)`, as `avatar-profile-store.ts` does for the avatar
address `avatar-url-guard.ts` closes to clients. Not raw SQL: the adapter also refreshes the user held
in live sessions.

**Note**: The `/change-email` endpoint uses Better Auth 1.5's native email enumeration protection —
it always returns 200 OK regardless of whether the target email exists. This follows OWASP best
practices by preventing email enumeration attacks.

### Plugin Configuration

| Plugin         | When Enabled                                                         | Config                                                                                                                       |
| -------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `openAPI`      | Always                                                               | `{ disableDefaultReference: true }`                                                                                          |
| `admin`        | When `authConfig` exists                                             | `defaultRole: authConfig.defaultRole ?? 'member'`, `adminRoles: ['admin']`                                                   |
| `apiKey`       | When `authConfig?.apiKeys`                                           | `enableSessionForAPIKeys: true` (**mandatory** — see below), `apiKeyHeaders: 'x-api-key'`, role-derived `defaultPermissions` |
| `twoFactor`    | When `authConfig?.twoFactor`                                         | No arguments (modelName removed)                                                                                             |
| `magicLink`    | When `magicLink` strategy enabled                                    | `sendMagicLink` handler from email-handlers                                                                                  |
| `emailOTP`     | When `emailOTP` strategy enabled                                     | `sendVerificationOTP` handler from email-handlers                                                                            |
| `organization` | Every app with `auth`                                                | Groups, and customer organisations (ADR-185, being built): `docs/infrastructure/auth/organization-plugin.md`                 |
| `oauthServer`  | **When `authConfig` exists** — NOT gated on `authConfig.oauthServer` | `jwt()` + `mcp(...)` — OAuth-server (issue tokens for downstream apps) + the MCP protected resource                          |

> **`oauthServer` is on for every auth-enabled app.** The row above is easy to misread,
> and this file previously stated it wrongly. `buildOauthServerPlugin`
> (`src/infrastructure/auth/better-auth/plugins/oauth-server.ts`) returns `[]` on
> `if (!authConfig) return []` and on nothing else — there is no branch reading
> `authConfig.oauthServer`. So configuring `app.auth` at all mounts `jwt()` **and**
> `mcp()`, with the `/.well-known/jwks.json` endpoint and Dynamic Client
> Registration that come with them. Treat it as part of the auth surface area of every
> app, not as an opt-in feature.
>
> **`mcp()` IS the OAuth provider — it is not composed alongside `oauthProvider()`.**
> Since MCP authentication moved onto Better Auth's own provider, the plugin array holds
> `mcp()` where it once held `oauthProvider()`, and the two cannot be composed together.
> Do not "restore" `oauthProvider()` to the array; the source comment at the call site
> says so for the same reason. The `@better-auth/oauth-provider` **package** is still a
> dependency — `auth-routes.ts` imports `oauthProviderAuthServerMetadata` and
> `oauthProviderOpenIdConfigMetadata` from it — so finding the package in `package.json`
> is not evidence the plugin is mounted.

> **`@better-auth/cimd` is installed ahead of its wiring (ADR-029 A1.3).** The Client ID
> Metadata Document plugin lets an MCP client such as Claude identify itself by an `https`
> URL as its `client_id`, which the server fetches and validates. It is decided to compose
> `cimd()` after `mcp()` **only when MCP is on** (`MCP_ENABLED`), never for every app with
> sign-in, with no schema key and no environment variable. Until that wiring lands, the
> package is a declared dependency that nothing imports, allowed by its own
> `ignoreDependencies` entry in `knip.config.ts`; the wiring commit removes that entry.
>
> It is pinned **exactly**, in lockstep with the rest of the family, for the reasons in
> "Vendored Upstream Source" above, and because its peers (`better-auth`,
> `@better-auth/core`, `@better-auth/oauth-provider`) are caret ranges a newer patch would
> satisfy. It is also in the `better-auth` row of
> `scripts/baselines/vendored-snapshots.json`, so a bump of `better-auth` that leaves
> `@better-auth/cimd` behind fails `Vendored Snapshot Drift`. It has no runtime
> dependencies of its own.
>
> **Its metadata fetch goes through Sovrium's egress guard, not the plugin's Node
> transport.** The plugin requires a `fetchClientMetadataResource` that resolves once,
> refuses special-use addresses, pins the connection and refuses redirects; it ships one at
> `@better-auth/cimd/node`. That transport works under Bun, but it calls `node:dns` and
> `node:https` directly, so it ignores the operator's outbound policy
> (`SOVRIUM_EGRESS_PROXY`, `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`) and the test resolver
> hints. The adapter is built over `judgeHost` + `pinnedRequest`
> (`src/infrastructure/egress/host-resolution.ts`) and `withFetchTimeout` instead.

> **`enableSessionForAPIKeys: true` is what makes an API key authenticate at all.** Omit
> it and the plugin's `before` hook never matches — `findApiKeyAndConfig` opens with
> `if (!config.enableSessionForAPIKeys) continue`, the default being `false` — so the
> `x-api-key` header is silently ignored and **every keyed request 401s with nothing
> logged**. Upstream labels the option "not recommended for production" because it mints a
> session for a long-lived credential; that is exactly the intended behaviour here, and the
> reason the key is hashed at rest, revocable, and scoped to its creator. The full rationale
> for all three options lives in the doc comment on `buildApiKeyPlugin`
> (`plugins/api-key.ts`) — read it there rather than re-deriving it.

> **An option left unset is still in force.** Before enabling a plugin or an option, read its defaults
> in `vendor/better-auth/`. The API-key plugin limits every key to 10 requests per 24 hours unless told
> otherwise, a cap no configuration of ours mentions, so `buildApiKeyPlugin` sets
> `rateLimit: { enabled: false }` explicitly. Keep it.

### Better Auth 1.7 behaviour changes

Three 1.7 changes are recorded here because each one broke something that typechecked
cleanly. The authoritative contract for the two OAuth ones — including the acceptance
criteria — is
`@docs/user-stories/as-developer/authentication/oauth-server.md`; this is the pointer, not
the specification.

| Change                                                                    | Consequence                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Dynamic client registration defaults `application_type` to OIDC's `"web"` | A `web` client **may not use an http loopback redirect URI**, so an MCP or CLI client registering `http://127.0.0.1:…` must send `application_type: "native"` explicitly. The AS does not infer it from the URI, deliberately. |
| `/oauth2/introspect` requires client authentication (RFC 7662 §2.1)       | A public client can no longer introspect. `/oauth2/revoke` stays asymmetric — it needs only `client_id`, which RFC 7009 permits — and that asymmetry is intentional, not an oversight to "fix".                                |
| `oauthProvider()`'s `silenceWarnings` option was removed                  | **Invisible to typecheck**: the options type accepted the key silently, so it was dead config rather than a compile error. Do not reintroduce it.                                                                              |

Issuer-scoped account identity was the fourth 1.7 change — and **1.7.3 reverted it**
(upstream PR #11153, "restore sign-in compatibility with 1.6 databases"). Accounts are
identified by `(providerId, accountId)` again; Better Auth no longer reads or writes the
`account.issuer` column. Sovrium followed on 2026-10-04 with the 1.7.7 bump:
`account-issuer.ts` is deleted and `invitation-queries.ts` keys credential rows on
`(userId, providerId = 'credential')`. The bump surfaced this through two RED invitation
specs: Better Auth wrote the throwaway credential row with a NULL issuer, so the old
issuer-filtered delete removed nothing and accept left two credential rows behind.

The column and its `account_issuer_accountId_uidx` unique index are **retired but still
present** on both dialects. Upstream asks SQL databases to make `issuer` nullable (it
always was here) and to drop the index; the index is inert in practice, because both
PostgreSQL and SQLite treat NULLs as distinct and nothing writes a non-null issuer any
more. Dropping the index and the column, with the boot-time issuer preflight in
`migrate.ts`, is an open follow-up rather than part of the dependency refresh. Any code
writing `account` rows directly must now match Better Auth's `(providerId, accountId)`
identity and never rely on `issuer`.

### Email Handlers

Factory pattern in `email-handlers.ts`:

- `createEmailHandlers(authConfig?)` returns `{ passwordReset, verification, magicLink }`
- Supports custom templates with variable substitution: `$name`, `$url`, `$email`, `$organizationName`, `$inviterName`
- Silent error handling (prevents user enumeration attacks)

### Auth Routes Setup

```typescript
// src/presentation/api/auth/better-auth-routes.ts
export function setupAuthRoutes(honoApp, app?) {
  if (!app?.auth) return honoApp // No auth = all /api/auth/* returns 404

  const authInstance = createAuthInstance(app.auth)

  // 1. Auth check middleware for admin routes (401 before parameter validation)
  // 2. Rate limiting middleware for admin routes
  // 3. Auth rate limiting for sign-in/sign-up/password-reset
  // 4. Mount Better Auth handler at /api/auth/*

  return appWithRateLimit.on(['POST', 'GET'], '/api/auth/*', async (c) => {
    return authInstance.handler(c.req.raw)
  })
}
```

**`/api/auth/admin/*` is guarded twice.** `applyAdminRoleCheckMiddleware`
(`src/presentation/api/auth/auth-middleware.ts`) matches the path and answers 404 to a caller who is not
an administrator, before the route's own guard runs. Changing who may call one of these endpoints
therefore means changing both: `ADMIN_ROLE_CHECK_EXEMPT_PATHS` hands the role decision to the route
(a session is still required), which must then make it itself, as `requireInviteCaller` does. Editing
the route's guard alone looks as if nothing happened.

### Session Configuration

Sovrium uses Better Auth's **default session settings** — no explicit session config is provided. See the official docs for default values.

### Security Settings

```typescript
// src/infrastructure/auth/better-auth/auth.ts
trustedOrigins: [baseURL],
advanced: buildAdvancedConfig(), // { useSecureCookies: !relaxed, disableCSRFCheck: relaxed }
```

**`trustedOrigins` is the app's own origin, never `'*'`.** This block asserted a
wildcard until 2026-09-10, and that was wrong in the most damaging direction
available: a reader auditing the posture was told it was wide open when it is
not, and a reader copying it as intended config would have opened it. The scoped
origin is load-bearing beyond CSRF — it is also what makes an external-origin
`redirectTo` on the password-reset endpoint an untrusted origin rather than a
followed one. The `pre-launch-security-checklist.md` sibling has had this right
throughout; where the two disagree, the checklist and the code win over this page.

**The gate is the deployment's transport posture, not `NODE_ENV`.**
`buildAdvancedConfig` reads `isTransportRelaxed()`
(`src/infrastructure/process/security-posture.ts`), which is true when the master
opt-out `SOVRIUM_ALLOW_INSECURE=1` is set **or** the resolved bind host is
loopback (`localhost`, `127.0.0.0/8`, `::1`). The bind host resolves
most-specific-first: an explicit `ServerConfig.hostname`, then the host of
`BASE_URL`, then `HOSTNAME`, then `localhost`. A public deployment that sets only
`BASE_URL` is therefore correctly classified non-loopback and keeps secure
cookies plus CSRF enforcement. `NODE_ENV` does not enter into this decision at
all — it still gates asset caching elsewhere, but not this.

Two consequences of the gate being transport posture rather than `NODE_ENV`:

- **`0.0.0.0` and `::` are deliberately NOT loopback.** They are the wildcard
  bind — every interface the machine has — so the ordinary container idiom
  `HOSTNAME=0.0.0.0` is a public bind and keeps the secure posture. Treating
  them as loopback is what once disabled CSRF and dropped `Secure` from session
  cookies on the most exposed bind there is.
- **A malformed `BASE_URL` must not fall through to relaxed**, and setting
  `NODE_ENV=production` would not rescue it, because nothing here reads it.

## References

- Official documentation: https://better-auth.com/
- LLM-optimized reference: https://better-auth.com/llms.txt
- GitHub: https://github.com/better-auth/better-auth
