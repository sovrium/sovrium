# Security Enforcement

> **Feature Area**: Authentication - Security Features
> **Schema**: `src/domain/models/app/auth/`
> **E2E Specs**: `specs/authentication/security-enforcement.spec.ts`

---

## US-AUTH-SECURITY-ENFORCEMENT: Authentication Security Enforcement

**As a** developer,
**I want to** protect authentication endpoints from abuse and fully hide them when auth is disabled,
**so that** malicious actors cannot brute-force credentials, enumerate users, or probe disabled features.

### Configuration

```yaml
# Auth enabled — rate limiting protects sign-in/sign-up/password reset
auth:
  strategies:
    - type: emailAndPassword
# Note: Rate limiting is configured at the Better Auth server level,
# not in the AppSchema. The auth config enables the endpoints that
# are protected by rate limiting.
```

```yaml
# Auth disabled — simply omit the auth key
name: my-public-app
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                              | Status |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-RATE-001                          | Returns 429 after exceeding sign-in rate limit                                                                                                                                                                                         | ✅     |
| API-AUTH-RATE-002                          | Resets sign-in rate limit after window expires                                                                                                                                                                                         | ✅     |
| API-AUTH-RATE-003                          | Returns 429 after exceeding password reset rate limit                                                                                                                                                                                  | ✅     |
| API-AUTH-RATE-004                          | Returns 429 after exceeding sign-up rate limit                                                                                                                                                                                         | ✅     |
| API-AUTH-RATE-005                          | Includes Retry-After header in 429 response                                                                                                                                                                                            | ✅     |
| API-AUTH-RATE-006                          | Rate limits by IP address, not session                                                                                                                                                                                                 | ✅     |
| API-AUTH-RATE-007                          | Rotating `X-Forwarded-For` per attempt does not mint a fresh sign-in bucket when no proxy is trusted; the 21st attempt is still refused                                                                                                | ✅     |
| API-AUTH-RATE-008                          | With one trusted hop, buckets follow the proxy-appended address read right-to-left: a second client behind the proxy is unaffected, and a rotating forged leading entry stays limited                                                  | ✅     |
| API-AUTH-RATE-009                          | Password-reset limit holds when the forwarding header is forged: the 11th rotated-header request is refused                                                                                                                            | ✅     |
| API-AUTH-DISABLED-001                      | Returns 404 for sign-up when auth disabled                                                                                                                                                                                             | ✅     |
| API-AUTH-DISABLED-002                      | Returns 404 for sign-in when auth disabled                                                                                                                                                                                             | ✅     |
| API-AUTH-DISABLED-003                      | Returns 404 for session endpoints when auth disabled                                                                                                                                                                                   | ✅     |
| API-AUTH-DISABLED-004                      | Returns 401 for admin endpoints when not authenticated                                                                                                                                                                                 | ✅     |
| API-AUTH-SECRET-001                        | An explicit `AUTH_SECRET` wins over the derived value, so sessions survive a root-secret change                                                                                                                                        | ✅     |
| API-AUTH-SECRET-002                        | With no `AUTH_SECRET` the value is derived from the root secret, never from Better Auth's public default                                                                                                                               | ✅     |
| API-AUTH-SECRET-003                        | A changed auth secret regenerates unreadable JWT signing keys at boot and warns, instead of answering 500                                                                                                                              | ✅     |
| API-AUTH-SECURITY-ENFORCEMENT-REGRESSION   | Rate limiting + disabled-auth enforcement                                                                                                                                                                                              | ✅     |
| API-AUTH-SECURITY-ENFORCEMENT-REGRESSION-2 | Auth secret is explicit-first, otherwise derived from the root secret                                                                                                                                                                  | [ ]    |
| API-AUTH-RATE-010                          | With one trusted hop, a rotating `X-Real-IP` cannot mint a fresh rate-limit bucket behind a fixed forwarding chain                                                                                                                     | ✅     |
| API-AUTH-RATE-011                          | Magic-link requests are capped at 5 per window from one address; the 6th answers 429 with Retry-After and no 6th mail is sent                                                                                                          | ✅     |
| API-AUTH-RATE-012                          | Email one-time-code requests are capped at 3 per window from one address; the 4th answers 429 with Retry-After and no 4th code is sent                                                                                                 | ✅     |
| API-AUTH-RATE-013                          | Password-reset codes requested through the legacy one-time-code route are capped at 3 per window from one address; the 4th answers 429 and sends nothing                                                                               | ✅     |
| API-AUTH-RATE-014                          | Verification-mail resends are capped at 3 per window from one address; the 4th answers 429 with Retry-After and no 4th mail is sent                                                                                                    | ✅     |
| API-AUTH-RATE-015                          | Email-change requests are capped at 3 per window from one address, so a signed-in account cannot mail an arbitrary address repeatedly; the 4th answers 429                                                                             | ✅     |
| API-AUTH-RATE-016                          | Password-reset codes are capped at 3 per window from one address; the 4th answers 429 with Retry-After and no 4th code is sent                                                                                                         | ✅     |
| API-AUTH-RATE-017                          | After 5 wrong authenticator codes the sign-in challenge is cancelled, so even the right code is refused until the person signs in again                                                                                                | ✅     |
| API-AUTH-RATE-018                          | After 3 wrong one-time codes the mailed code is spent, so even the right code is refused                                                                                                                                               | ✅     |
| API-AUTH-RATE-019                          | A magic-link token signs in once; following the same link a second time opens no session                                                                                                                                               | ✅     |
| API-AUTH-RATE-020                          | Invitations are capped at 10 per window from one address, whatever role sends them; the 11th answers 429 with Retry-After and no 11th invitation is mailed                                                                             | ✅     |
| API-AUTH-RATE-021                          | One address receives at most 5 codes or links per window across every route that mails one, whoever asks and however the address is cased; the 6th answers 429 with Retry-After and sends nothing, while another address is unaffected | ✅     |
| API-AUTH-RATE-022                          | After 10 failed code checks for one address within 15 minutes, every route that checks a mailed code refuses that address with 429 before checking, even with the right code, while another address still signs in                     | ✅     |
| API-AUTH-RATE-023                          | 30 simultaneous code guesses for one address let at most 10 reach the code check; the rest answer 429                                                                                                                                  | ✅     |

> ### API-AUTH-RATE-008 and API-AUTH-RATE-010 read the client through `X-Forwarded-For`
>
> Behind a declared proxy (`TRUSTED_PROXY_HOPS=1`) two clients are told apart by
> the `X-Forwarded-For` entry the proxy appended, which is what `-008` asserts.
> `X-Real-IP` and `CF-Connecting-IP` are the client's address only when
> `TRUSTED_CLIENT_IP_HEADER` names one of them (DEC-1471, story
> `as-developer/security/api-ip-ceiling-client-address.md`), so `-010`'s changing `X-Real-IP`
> beside a fixed chain keeps one budget, and `-008` names its two clients in
> the chain rather than in `X-Real-IP`.

### Every Endpoint That Sends Mail Is Limited Per Address

Better Auth's own limiter is switched off in favour of Sovrium's middleware, which keeps one table
of per-endpoint budgets covering every route that mails someone, so nobody can be flooded with mail
from one client (DEC-289). The list of guarded routes is derived from that table, so a route cannot be
budgeted but unguarded, or the reverse. Budgets count requests from one client address in the shared window
(`RATE_LIMIT_WINDOW_SECONDS`, 60 s by default) and answer `429` with
`Retry-After` once spent. The request past the budget sends nothing.

| Route                                             | Budget per window | Mails                                       |
| ------------------------------------------------- | ----------------- | ------------------------------------------- |
| `POST /api/auth/sign-in/email`                    | 20                | verification resend, when required          |
| `POST /api/auth/sign-up/email`                    | 20                | verification, when required                 |
| `POST /api/auth/request-password-reset`           | 10                | reset link                                  |
| `POST /api/auth/sign-in/magic-link`               | 5                 | sign-in link, to any address                |
| `POST /api/auth/email-otp/send-verification-otp`  | 3                 | one-time code                               |
| `POST /api/auth/email-otp/request-password-reset` | 3                 | reset code                                  |
| `POST /api/auth/forget-password/email-otp`        | 3                 | reset code (legacy route)                   |
| `POST /api/auth/send-verification-email`          | 3                 | verification link, to an unverified account |
| `POST /api/auth/change-email`                     | 3                 | verification link, to the NEW address       |
| `POST /api/auth/admin/invite-user`                | 10                | invitation, to any address                  |

The numbers follow the plugins' own defaults where one exists (5 for magic
links, 3 for one-time codes) and Better Auth's built-in rule for the two core
routes (3 per minute for verification resends and email changes).
Invitations sit outside Better Auth: a role granted `canInvite` mails an
address through Sovrium's own invitation route, which the admin limiter (10
per second) counts by the second, so it carries a budget of 10 per
window as well.

Guessing is bounded separately, by the challenge rather than the address:
an authenticator sign-in challenge is cancelled after 5 wrong codes, a mailed
one-time code is spent after 3 wrong attempts, and a magic-link token works
once. `API-AUTH-RATE-017` to `-019` pin those three.

### Budgets Keyed on the Target Address

The budgets above count requests from one client address, so a caller with
many addresses, or one that spreads its requests over several routes, can
still aim every route at the same inbox. Two budgets are therefore keyed on
the address named in the request body (trimmed and lower-cased):

- **Sends.** One address receives at most 5 codes or links per window
  (`RATE_LIMIT_WINDOW_SECONDS`) across the six routes that mail one: sign-in
  link, one-time code, both reset-code routes, the reset link and the
  verification resend. The per-client rows still apply and are checked first.
  The request past the budget answers `429` with `Retry-After` in the shared
  `RATE_LIMITED` envelope and sends nothing (`API-AUTH-RATE-021`).
- **Code checks.** A mailed code is spent after 3 wrong attempts. Across the
  codes requested for one address, every failed check on the four routes that
  check a mailed code counts, and a success clears the count. After 10 failures within 15 minutes the next
  attempt for that address is refused before the code is checked, even the
  right code, with `429`, `Retry-After` and the `TOO_MANY_CODE_ATTEMPTS` code
  (`API-AUTH-RATE-022`). An attempt counts when it starts, so a burst of
  parallel guesses gets no more than 10 checks (`API-AUTH-RATE-023`).

Implementation references:

- Budgets: `getAuthRateLimitConfigs` in `src/presentation/api/auth/auth-route-utils.ts`
- Mounting: `applyAuthRateLimitMiddleware` in `src/presentation/api/auth/better-auth-routes.ts`
- Better Auth's limiter, left off: `buildRateLimitConfig` in `src/infrastructure/auth/better-auth/auth.ts`

### The Auth Secret Is Derived, Not Defaulted

`SOVRIUM_ENCRYPTION_KEY` is the root secret for all cryptographic purposes, and `AUTH_SECRET` is
derived from it when unset, through a **distinct scrypt salt** (`sovrium-auth-salt` alongside
`sovrium-token-salt`), because feeding the same string to both an AES-GCM key and an HMAC signing
secret is a key-reuse anti-pattern. A deployment that sets no environment variable signs with a secret
of its own, never with a default anyone can read.

An explicit `AUTH_SECRET` still wins, and that precedence is non-negotiable:
deriving one for a deployment that already supplies its own would invalidate
every live session on upgrade. API-AUTH-SECRET-001 is a guard for exactly that.

API-AUTH-SECRET-002's discriminating assertion is that a session stops validating
when the ROOT secret changes: a fixed default would be identical under both roots
and the session would survive. The paired positive control (same root ⇒ session
survives) is what stops the negative from being satisfiable by an unrelated failure.

### A Changed Auth Secret Keeps the App Signing In

Better Auth's JWT plugin keeps an EdDSA signing key in `auth.jwks` with the
private half encrypted under the auth secret. When the secret changes, a row it
can no longer read is **regenerated** at boot (API-AUTH-SECRET-003): it is
derived key material with no user data in it, the opposite of
APP-CONNECTION-KEYID-003, where the row IS user data and the boot refuses.
Tokens signed before stop verifying, and the boot says so with a `⚠`. The JWT
plugin is enabled for every auth-enabled app as a peer requirement.

### Implementation References

- Root secret + subkey derivation: `src/infrastructure/crypto/root-secret.ts`
- JWKS boot repair: `src/infrastructure/auth/better-auth/jwks-rekey.ts`
- Better Auth wiring: `src/infrastructure/auth/better-auth/auth.ts` (derive when `AUTH_SECRET` is unset)
- E2E spec: `specs/authentication/security-enforcement.spec.ts`

---

## Coverage Summary

| User Story                   | Title                               | Spec Count | Status  |
| ---------------------------- | ----------------------------------- | ---------- | ------- |
| US-AUTH-SECURITY-ENFORCEMENT | Authentication Security Enforcement | 30         | Partial |
| **Total**                    |                                     | **30**     |         |
