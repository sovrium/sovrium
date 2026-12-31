# Bootstrap Mode — Build From Nothing

> **Feature Area**: Authentication / Operations - First-Admin Bootstrap
> **Schema**: `src/domain/models/process-env/bootstrap-token.ts`
> **API Routes**: `POST /api/admin/bootstrap/claim`
> **Use Cases**: `src/application/use-cases/auth/bootstrap-token.ts` (`generateBootstrapTokenIfNeeded`, `claimBootstrapToken`)
> **E2E Specs**: `specs/bootstrap-no-config.spec.ts`

---

## Overview

The vision: an operator runs the Sovrium binary on a fresh server with only `DATABASE_URL` set, opens the URL, builds the entire app live. To make that work, Sovrium needs a way to provision the FIRST admin without any config — there is no existing user to authenticate, no schema to admin against, just a running process and an empty database.

Sovrium ships **two complementary bootstrap paths**:

1. **Env-var bootstrap** (`AUTH_ADMIN_EMAIL` + `AUTH_ADMIN_PASSWORD` + `AUTH_ADMIN_NAME`): the operator sets these on first launch; the server provisions the admin at startup.
2. **Token bootstrap** (this story): when NO `AUTH_ADMIN_EMAIL` is set AND no users exist, the server generates a one-time bootstrap token at startup, prints it to stdout, and accepts a single `POST /api/admin/bootstrap/claim` request that exchanges the token for the first admin.

The token path is for operators who don't want to put credentials in environment variables. They run the binary, copy the token from the launch banner, fire one curl, and they have a first admin.

**Critical security properties**:

- The token is 256-bit cryptographically random (`randomBytes(32).toString('hex')`).
- Only the SHA-256 hash is persisted; the plaintext is printed to stdout exactly once and never logged.
- Tokens expire after 1 hour.
- A token can only be claimed once. Subsequent claims with the same token fail with 401.
- Once any admin exists, the route returns 404 — the bootstrap window has closed. Even with a valid (somehow-leaked) token, the route refuses to operate after the first user is created.

---

## US-BOOTSTRAP-NO-CONFIG: First-admin via env-var or one-time bootstrap token

**As a** operator,
**I want to** the server to provision the first admin via either `AUTH_ADMIN_*` env vars OR a one-time bootstrap token printed to stdout when neither env nor any user exists,
**so that** I can stand Sovrium up on a fresh server with only `DATABASE_URL` set and claim the first admin without putting credentials in env vars.

### Env-var path

When `AUTH_ADMIN_EMAIL`, `AUTH_ADMIN_PASSWORD`, and `AUTH_ADMIN_NAME` are set on a fresh DB, the server provisions the admin at boot. If a user already exists, the env-var path no-ops. No bootstrap token is generated when AUTH_ADMIN_EMAIL is set.

### Platform path (an app hosted on Sovrium Cloud)

When `AUTH_ADMIN_EMAIL` is set with no `AUTH_ADMIN_PASSWORD`, the platform sign-in variables are set (`US-USER-MGMT-PLATFORM-SSO`) and `SOVRIUM_PLATFORM_SSO_ADMIN_SUBJECT` names a Cloud user, an app that has no human user yet seeds its first admin with **no password** and binds it to that Cloud user by id. Its owner opens the console with **Sign in with Sovrium Cloud**; an email the Cloud changes later changes nothing. No bootstrap token is generated. When `AUTH_ADMIN_PASSWORD` is set too, the password path keeps priority. `AUTH_ADMIN_EMAIL` with neither a password nor the platform variables logs a startup warning.

### Token path

When neither `AUTH_ADMIN_EMAIL` nor any user exists, the server generates a 64-hex-char token at boot, prints it to stdout exactly once, and persists only the SHA-256 hash.

### Token claim

```
POST /api/admin/bootstrap/claim
Authorization: Bearer 7c9f8b2a1d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f90
Content-Type: application/json

{ "email": "admin@example.com", "password": "AdminPass123!", "name": "Operator" }
```

Returns `{ success: true, userId, email }`. The new user has `role: 'admin'` and `email_verified: true`.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                   | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SCHEMA-BOOTSTRAP-001        | When `AUTH_ADMIN_EMAIL` is set on a fresh DB, the admin is provisioned at boot AND no bootstrap token is generated                                                                                          | ✅     |
| APP-SCHEMA-BOOTSTRAP-002        | When `AUTH_ADMIN_EMAIL` is set but a user already exists, no admin is recreated and no bootstrap token is generated                                                                                         | ✅     |
| APP-SCHEMA-BOOTSTRAP-003        | When neither `AUTH_ADMIN_EMAIL` nor any user exists, the server prints a 64-char hex bootstrap token to stdout exactly once at boot                                                                         | ✅     |
| APP-SCHEMA-BOOTSTRAP-004        | The plaintext token never appears in the database — only the SHA-256 hex digest is persisted in `system.sovrium_bootstrap_tokens`                                                                           | ✅     |
| APP-SCHEMA-BOOTSTRAP-005        | `POST /api/admin/bootstrap/claim` with the printed token + valid body returns 200 and creates the first admin                                                                                               | ✅     |
| APP-SCHEMA-BOOTSTRAP-006        | The newly-created admin has `role: 'admin'` and `emailVerified: true`                                                                                                                                       | ✅     |
| APP-SCHEMA-BOOTSTRAP-007        | After claim, sign-in with the claimed email + password returns 200 with a session cookie                                                                                                                    | ✅     |
| APP-SCHEMA-BOOTSTRAP-008        | A second `POST /claim` with the same token returns 401 (`code` does not leak whether the token is unknown vs already-used)                                                                                  | ✅     |
| APP-SCHEMA-BOOTSTRAP-009        | Once any user exists, the route returns 404 even with a syntactically valid (different) token — the bootstrap window has closed                                                                             | ✅     |
| APP-SCHEMA-BOOTSTRAP-010        | A `POST /claim` with a syntactically-valid but unrecognised token returns 401, indistinguishable from the already-used response                                                                             | ✅     |
| APP-SCHEMA-BOOTSTRAP-011        | A bootstrap token whose `expiresAt` has passed cannot be claimed — `POST /claim` returns 401                                                                                                                | ✅     |
| APP-SCHEMA-BOOTSTRAP-012        | On an app with no user, `AUTH_ADMIN_EMAIL` with no password and the platform sign-in variables with an admin subject seed an admin with no password, bound to that Cloud user, and print no bootstrap token | ✅     |
| APP-SCHEMA-BOOTSTRAP-013        | The seeded admin signs in through the Cloud by their Cloud user id, even once the Cloud reports another email, and nobody signs in to it with a password                                                    | ✅     |
| APP-SCHEMA-BOOTSTRAP-014        | When the app already has a user, the platform seed creates no admin, binds nothing and prints no bootstrap token                                                                                            | ✅     |
| APP-SCHEMA-BOOTSTRAP-015        | `AUTH_ADMIN_EMAIL` with neither a password nor the platform sign-in variables logs a startup warning naming what is missing, and creates no admin                                                           | ✅     |
| APP-SCHEMA-BOOTSTRAP-016        | On an app that declares an agent, the printed token claims the first admin                                                                                                                                  | ✅     |
| APP-SCHEMA-BOOTSTRAP-REGRESSION | Full bootstrap journey: start no-config server → parse token → claim → sign in → invoke `/api/admin/schema/status` (admin route works end-to-end)                                                           | ✅     |

### Implementation Notes

- **Stable error envelope**: every failure path (404 outside-mode, 401 unknown/expired/used) uses the canonical `{ success: false, message, code }` shape. The `message` distinguishes them for human operators ("Bootstrap not available", "Invalid or expired bootstrap token") but the `code` does NOT differentiate why the 401 happened — that distinction would itself be an information leak.
- **Email verification short-cut**: the new admin has `emailVerified: true` because possession of the bootstrap token is a stronger proof than the verification email round-trip. This applies only to the bootstrap path; subsequent users created via `POST /admin/create-user` follow the configured email-verification flow.
- **No body-token fallback**: the token MUST be in the `Authorization: Bearer` header. Body parameters are NOT accepted as a token source — this prevents accidental token-in-URL leaks via server access logs.
- **Race condition on claim**: the claim flow does an atomic UPDATE on the token row (`SET used_at = now() WHERE token_hash = ? AND used_at IS NULL RETURNING ...`). Two concurrent claim attempts with the same token can't both win; the loser sees 401 (already-used).
- **Bootstrap-mode detection at request time**: `isBootstrapMode()` re-checks at each request (not at boot). This means the route naturally goes from 200 → 404 the moment the first admin is created, without requiring a server restart.

### Implementation References

- **Domain Model**: `src/domain/models/process-env/bootstrap-token.ts`
- **Use Case**: `src/application/use-cases/auth/bootstrap-token.ts`
- **Route Handler**: `src/presentation/api/server/bootstrap-routes.ts`
- **Server Boot Hook**: `src/infrastructure/server/server.ts` (mounts route unconditionally; mode check happens inside the handler)

---

## Regression Tests

| Spec ID                           | Workflow                                                                                                                    | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-SCHEMA-BOOTSTRAP-REGRESSION` | Full bootstrap: spawn no-config server → parse token from stdout → claim → sign in → invoke admin endpoint with new session | ✅     |

---

## Coverage Summary

| User Story             | Title                                               | Spec Count               | Status   |
| ---------------------- | --------------------------------------------------- | ------------------------ | -------- |
| US-BOOTSTRAP-NO-CONFIG | First-admin via env-var or one-time bootstrap token | 16 @spec + 1 @regression | Complete |
| **Total**              |                                                     | **17 tests**             |          |
