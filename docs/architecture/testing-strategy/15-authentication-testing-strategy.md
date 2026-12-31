# Authentication Testing Strategy

> **Document Version**: 0.1.0
> **Last Updated**: 2026-08-26
> **Status**: Active

## Overview

This document describes how to authenticate requests in Sovrium's E2E tests, and how
authentication tests are organised.

> **⚠️ Read this before writing an authenticated test.** Sovrium accepts exactly **two**
> credential forms on its `/api/*` surface: a **session cookie** and the **`x-api-key`**
> header. An `Authorization: Bearer` token **does not authenticate** — a test written that
> way fails with a `401` that has nothing to do with what the test is checking. An earlier
> revision of this document prescribed the Bearer form throughout; it was wrong. See
> [The Bearer trap](#the-bearer-trap) for the measurement and the mechanism.

## Credential forms

| Form                                             | Where it works                                             | Use in tests                                                         |
| ------------------------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| **Session cookie** (`better-auth.session_token`) | Every auth-gated `/api/*` route                            | **Default.** `createAuthenticatedUser` / `signUp` + `page.request`   |
| **`x-api-key: <key>`**                           | Every auth-gated `/api/*` route, when `auth.apiKeys` is on | `createApiKeyAuth` fixture — returns `{ headers: { 'x-api-key' } }`  |
| **`Authorization: Bearer <token>`**              | **Nowhere on `/api/*`.** Resolves nothing → `401`          | **Never.** Only as the _negative_ assertion in an auth-contract spec |

There is one genuine inbound `Authorization: Bearer` in the codebase, and it is **not** part
of this surface: `POST /api/admin/bootstrap/claim` carries the one-time first-admin token in a
Bearer header, parsed by its own `extractBearer` helper in
`src/presentation/api/server/bootstrap-routes.ts` — entirely independent of
`authMiddleware` and of Better Auth. Do not "correct" the bootstrap documentation to match
this page: that endpoint's Bearer form is real and is verified working.

## Default: cookie-based session auth

Authenticate through the browser context. The fixture signs a user up and the resulting
session cookie rides on every `page.request` call.

```typescript
// specs/api/tables/get.spec.ts
test.describe('GET /api/tables', () => {
  test(
    'API-TABLES-001: returns all tables for an authenticated user',
    { tag: '@spec' },
    async ({ page, startServerWithSchema, createAuthenticatedUser }) => {
      await startServerWithSchema(NOTES_APP)
      await createAuthenticatedUser({ email: 'user@example.com' })

      const response = await page.request.get('/api/tables')
      expect(response.status()).toBe(200)
    }
  )
})
```

### Setting a `cookie` header replaces the session cookie

Playwright's `page.request` attaches the browser context's cookies to every call **unless**
the call names its own `cookie` header, which then goes out instead (Playwright's
`_updateRequestCookieHeader` skips the jar when a `cookie` header is present). Other custom
headers (`origin`, `x-forwarded-for`, `x-api-key`) leave the session cookie in place. A test
that passes `cookie` to `page.request` therefore drops its session without saying so, and a
resulting `401` looks like an authorization bug rather than a fixture mistake.

When a test must send its own cookie, choose deliberately: either drive the request through
`page.request` with the jar, or open an explicit cookie-free context
(`playwright.request.newContext`) and send the cookie, or a key, by hand.

### Auth `POST`s name the origin a browser would

On a strict posture (a public `BASE_URL`, a non-loopback bind, or `TRUSTED_PROXY_HOPS`) Better
Auth refuses a cookie-bearing `POST` that names no `Origin`, and judges the `Origin` of a
sign-in or sign-up that names one. A browser always sends it; Playwright's request contexts
do not. So the harness adds it, as a browser on the app's page would send it
([DEC-1795](../../user-stories/decisions.md), point 5), on every `POST` to the server's own
`/api/auth/` routes that names none (`specs/fixtures/auth-origin.ts`):

| The server was booted with                | `Origin` sent                                       |
| ----------------------------------------- | --------------------------------------------------- |
| `env.BASE_URL` declared (non-empty)       | that URL's origin, e.g. `https://app.example.com`   |
| no `BASE_URL` (relaxed or behind a proxy) | the address the harness calls, `http://127.0.0.1:N` |

It is decided per boot, so a restart with other env, or a peer server with its own, sends its
own. Where it applies:

| Request context                                                                                                 | Covered                                                      |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `page.request`, the `request` fixture, and every fixture built on them (`signUp`, `createAuthenticatedUser`, …) | yes (`startServerWithSchema` and the CLI config-file server) |
| `oauthClient`'s admin registrar                                                                                 | yes, on every request of its context                         |
| `startPeerServer(…).request` / `requestAs(…)`                                                                   | yes, with the peer's own env                                 |
| `browser.newContext().request`, `playwright.request.newContext()`, Node `fetch`                                 | **no**: the spec built it and says what it sends             |
| a template's own server (`useSeededTemplate`, `startCliWithConfigFile`)                                         | **no**: the same                                             |

A spec opts out by naming `origin` itself: a forged one (`https://evil.example.com`), or `''`
(with `referer: ''`) to send none, as `specs/security/csrf-enforcement.spec.ts` does. Nothing
else is touched: a `GET`, a route outside `/api/auth/`, another server's address. A context
the harness does not cover that sends a cookie-bearing auth `POST` to a strict server must
name the origin itself (`specs/security/network-access.spec.ts` does, for its bare context).

## API keys: `x-api-key`

Self-service API keys authenticate with the **`x-api-key`** header — the
`@better-auth/api-key` plugin's default, and the only key header Sovrium accepts.

```typescript
const authHeaders = await createApiKeyAuth({ name: 'test-key' })
// → { headers: { 'x-api-key': 'sk_xxx...' } }

const response = await bareContext.get('/api/tables/notes/records', authHeaders)
```

> **The surface ships, and it is gated on config — which is the fixture trap.**
> `buildApiKeyPlugin` is registered in `buildAuthPlugins`
> (`src/infrastructure/auth/better-auth/auth.ts`), so `x-api-key` authenticates against any
> app whose config declares `auth.apiKeys`. Against an app that does **not**, the plugin
> returns `[]` (`plugins/api-key.ts`, first line of the factory) and the endpoints are
> genuinely absent: `POST /api/auth/api-key/create` answers `404` and `x-api-key` answers
> `401`.
>
> Those two statuses therefore mean _the fixture is pointed at an app without
> `auth.apiKeys`_ — not that the feature is missing. Read them as a config mistake in the
> test, and check the app config before touching the implementation.
>
> A banned owner's key does not authenticate: `rejectBannedOwner` wraps the vendor
> plugin's `before` hooks, because options alone cannot express that check.

### Isolation discipline for key tests

An assertion that _a key authenticates_ is worthless if a session cookie could have carried
the request. Mint the key through the browser session, then exercise it from a **fresh
`playwrightRequest.newContext()`** with its own empty cookie jar, and pair every positive
with a negative control (same context, no key, must `401`). Otherwise the test can pass
vacuously.

## The Bearer trap

### What was measured

Against a booted server (SQLite, `emailAndPassword`), on `/api/tables/notes/records`:

| Request                                            | Status |
| -------------------------------------------------- | ------ |
| No credential                                      | `401`  |
| `Authorization: Bearer <bare session token>`       | `401`  |
| `Authorization: Bearer <full signed cookie value>` | `401`  |
| `Cookie: better-auth.session_token=<same value>`   | `200`  |

Both Bearer spellings were tried precisely so the result cannot be dismissed as a
malformed token: the _same_ credential that returns `200` as a cookie returns `401` as a
Bearer token. The failure is in the branch, not in the token.

### Why it resolves nothing

`authMiddleware` (`src/presentation/api/middleware/auth.ts`) branches on the header:

```typescript
if (authHeader?.toLowerCase().startsWith('bearer ')) {
  const apiKey = authHeader.slice(7)
  const result = await auth.api.getSession({
    headers: new Headers({ authorization: apiKey }), // ← a NEW Headers, cookie discarded
  })
  processSessionResult(c, result)
} else {
  const result = await auth.api.getSession({
    headers: c.req.raw.headers, // ← forwards everything verbatim
  })
  processSessionResult(c, result)
}
```

Resolving a session from an `authorization` header requires Better Auth's **`bearer`
plugin**. `buildAuthPlugins` (`src/infrastructure/auth/better-auth/auth.ts`) registers
`openAPI`, `admin`, `apiKey`, `magicLink`, `emailOtp`, `oauthServer`, `organization` and
`twoFactor` — and no `bearer`. Without it, `getSession` reads **cookies**, and the branch
has just built a `Headers` that contains no cookie. It resolves `null`, every time.

The same shape exists in the OpenAPI route wiring; it is dead there for the same reason.

### The branch is off by design, and under test

**`API-AUTH-API-KEYS-008`** asserts that a valid API key presented as `Authorization: Bearer`
does **not** authenticate. A key travels in `x-api-key`: that request takes the **`else`**
branch, which forwards `c.req.raw.headers` verbatim, exactly what the API-key plugin's `before`
hook needs. The `bearer` plugin is not registered, and stays that way.

**Consequence for test authors**: `Authorization: Bearer` belongs in a Sovrium spec only as
the _negative_ half of an auth-contract assertion. It is never how you authenticate.

## Principle: separate auth-method test files

Authentication _mechanisms_ are tested in dedicated spec files, separate from the business
logic that happens to sit behind them:

```
specs/
├── authentication/
│   └── api-keys.spec.ts       # the x-api-key credential contract
└── api/tables/
    └── get.spec.ts            # business logic, authenticated by session cookie
```

### Rationale

1. **Test isolation** — a cookie-session regression fails the business-logic specs; a
   key-authentication regression fails only the credential spec. Failure attribution stays
   legible in CI logs.
2. **Architectural alignment** — the credential mechanism is an infrastructure concern;
   the endpoint's behaviour is application/domain. The test layout mirrors that split.
3. **Focused change sets** — a credential contract changes for entirely different reasons
   than a records endpoint does.

## Standard test categories

A credential-contract spec should cover:

**Authentication**

- ✅ `200`/`201` with a valid credential, from a cookie-free context
- ❌ `401` from the same context with no credential (the paired negative control)
- ❌ `401` with an invalid key
- ❌ `401` with an expired key
- ❌ `401` with the same key presented as `Authorization: Bearer` (the pinned dead branch)

**Permissions (role-based)**

- ✅ `200` when the role allows the action
- ❌ `403` when the role denies it

**Field-level permissions**

- ✅ protected fields excluded from the response by role
- ❌ `403` when writing to a protected field

## Spec ID convention

| Pattern                  | Example                  | Description                 |
| ------------------------ | ------------------------ | --------------------------- |
| `API-AUTH-API-KEYS-XXX`  | `API-AUTH-API-KEYS-008`  | API-key credential contract |
| `API-TABLES-XXX`         | `API-TABLES-001`         | Table listing               |
| `API-TABLES-RECORDS-XXX` | `API-TABLES-RECORDS-001` | Records CRUD                |
| `API-ACTIVITY-XXX`       | `API-ACTIVITY-001`       | Activity logs               |

## Related Documentation

- [Test File Naming Convention](./06-test-file-naming-convention.md)
- [Managing Red Tests with .fixme()](./04-managing-red-tests-with-fixme.md)
- [Testing Principles](./07-testing-principles.md)
- [Playwright Best Practices](./08-playwright-best-practices.md)
- User story: `docs/user-stories/as-developer/authentication/api-keys.md`

---

## Navigation

[← Part 14](./14-using-test-steps-for-readability.md) | [Part 16 →](./16-test-mocking-dependency-injection-over-mock-module.md)

**Parts**: [Part 1](./01-start.md) | [Part 2](./02-overview.md) | [Part 3](./03-testing-approach.md) | [Part 4](./04-managing-red-tests-with-fixme.md) | [Part 5](./05-quick-reference-when-to-write-tests.md) | [Part 6](./06-test-file-naming-convention.md) | [Part 7](./07-testing-principles.md) | [Part 8](./08-playwright-best-practices.md) | [Part 9](./09-test-execution-strategies.md) | [Part 10](./10-best-practices-summary.md) | [Part 11](./11-anti-patterns-to-avoid.md) | [Part 12](./12-enforcement-and-code-review.md) | [Part 13](./13-references.md) | [Part 14](./14-using-test-steps-for-readability.md) | **Part 15** | [Part 16](./16-test-mocking-dependency-injection-over-mock-module.md)
