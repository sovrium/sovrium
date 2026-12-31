# Platform Security Hardening

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/server/middleware/security-headers.ts`, `src/infrastructure/auth/better-auth/auth.ts`
> **E2E Specs**: `specs/security/*.spec.ts` (one file per story below)

---

## Overview

Sovrium ships a set of platform-wide, always-on security guarantees that do not
depend on per-app configuration. They are the codebase-level half of the
pre-launch security checklist (`docs/architecture/patterns/pre-launch-security-checklist.md`):

- **HTTP security response headers** — every response (page, API, asset, 404)
  carries a hardened header set (HSTS, `X-Content-Type-Options`,
  `X-Frame-Options`, Referrer-Policy, COOP/CORP, Permissions-Policy, and an
  **enforced**, structural Content-Security-Policy:
  `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`).
  Emitted in code by the `securityHeaders` middleware (built on Hono
  `secureHeaders`), registered app-wide ahead of every route, so the guarantee
  does not depend on a reverse-proxy being attached.
- **CSRF / cross-origin enforcement** — Better Auth's origin-check middleware
  rejects forged or provenance-stripped cross-origin requests. Enforcement is
  **secure-by-default**, gated on transport posture (non-loopback bind) rather
  than `NODE_ENV`; `trustedOrigins` is scoped to the app's own `BASE_URL` origin
  (never `'*'`).
- **Secure-by-default transport posture** — CSRF, secure cookies, the CORS
  allowlist and SSRF guarding of outbound requests all derive from one resolver
  (`src/infrastructure/process/security-posture.ts`) with individually-secure
  defaults and narrow, explicit opt-out env vars (`SOVRIUM_ALLOW_INSECURE`,
  `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`).
  The encryption key is not part of this posture: it is
  provisioned per install (see Cross-feature dependencies).
- **Injection and request-steering resistance** — record values reach SQL only
  as bound parameters, polluted keys cannot reach `Object.prototype`, and
  caller-supplied URLs cannot steer server-side requests to private targets.

Each story below names the specs that hold it. The no-committed-secrets story is
guarded by a Tier 1 script rather than an E2E spec.

---

## User Stories

| File                               | User Story                                  | Title                                                |
| ---------------------------------- | ------------------------------------------- | ---------------------------------------------------- |
| `response-headers.md`              | `US-SECURITY-RESPONSE-HEADERS`              | Hardened HTTP Security Headers                       |
| `csrf-enforcement.md`              | `US-SECURITY-CSRF-ENFORCEMENT`              | CSRF / Cross-Origin Enforcement                      |
| `cors-allowlist.md`                | `US-SECURITY-CORS-ALLOWLIST`                | Auth CORS does not reflect arbitrary origins         |
| `secure-cookies.md`                | `US-SECURITY-SECURE-COOKIES`                | Session cookies Secure on non-loopback bind          |
| `remote-schema-ssrf.md`            | `US-SECURITY-REMOTE-SCHEMA-SSRF`            | Remote schema loading is SSRF-guarded                |
| `file-action-ssrf.md`              | `US-SECURITY-FILE-ACTION-SSRF`              | File-action source resolution is SSRF-guarded        |
| `no-committed-secrets.md`          | `US-SECURITY-NO-COMMITTED-SECRETS`          | No Committed Secrets (.env CI guard)                 |
| `stored-xss-record-content.md`     | `US-SECURITY-STORED-XSS-RECORD-CONTENT`     | Record data cannot reach an HTML sink unescaped      |
| `forwarded-host-trust.md`          | `US-SECURITY-FORWARDED-HOST-TRUST`          | Printed address ignores unvouched forwarding headers |
| `api-ip-ceiling.md`                | `US-SECURITY-API-IP-CEILING`                | One address cannot drive unlimited session lookups   |
| `outbound-ssrf-surfaces.md`        | `US-SECURITY-OUTBOUND-SSRF-SURFACES`        | Caller-supplied URLs cannot steer server requests    |
| `prototype-pollution.md`           | `US-SECURITY-PROTOTYPE-POLLUTION`           | A polluted key cannot reach `Object.prototype`       |
| `sql-injection-record-api.md`      | `US-SECURITY-SQL-INJECTION-RECORD-API`      | Record-API payloads are stored, never executed       |
| `automation-entry-point-gates.md`  | `US-SECURITY-AUTOMATION-ENTRY-POINT-GATES`  | Every automation road re-checks trigger and role     |
| `automation-template-injection.md` | `US-SECURITY-AUTOMATION-TEMPLATE-INJECTION` | Run data stays a value in URLs, responses and JSON   |
| `network-access.md`                | `US-SECURITY-NETWORK-ACCESS`                | Credentials open nothing outside trusted networks    |
| `api-ip-ceiling-client-address.md` | `US-SECURITY-API-IP-CEILING-CLIENT-ADDRESS` | The client's address comes from the proxy's header   |

> The shared "Secure-by-Default Transport Posture" resolver/env-var contract is
> documented in the **"Secure-by-Default Transport Posture (shared resolver)"**
> section below (it has no user story of its own — it is the common substrate
> for the CSRF, CORS, secure-cookie and SSRF controls).

---

## Coverage Summary

| User Story                                | Title                                                | Spec Count               | Status  |
| ----------------------------------------- | ---------------------------------------------------- | ------------------------ | ------- |
| US-SECURITY-RESPONSE-HEADERS              | Hardened HTTP Security Headers                       | 9 @spec + 1 @regression  | Covered |
| US-SECURITY-CSRF-ENFORCEMENT              | CSRF / Cross-Origin Enforcement                      | 5 @spec + 1 @regression  | Covered |
| US-SECURITY-CORS-ALLOWLIST                | Auth CORS does not reflect arbitrary origins         | 3 @spec + 1 @regression  | Covered |
| US-SECURITY-SECURE-COOKIES                | Session cookies Secure on non-loopback bind          | 2 @spec + 1 @regression  | Covered |
| US-SECURITY-REMOTE-SCHEMA-SSRF            | Remote schema loading is SSRF-guarded                | 3 @spec + 1 @regression  | Covered |
| US-SECURITY-FILE-ACTION-SSRF              | File-action source resolution is SSRF-guarded        | 3 @spec + 1 @regression  | Covered |
| US-SECURITY-NO-COMMITTED-SECRETS          | No Committed Secrets (.env CI guard)                 | Tier 1 guard script      | Covered |
| US-SECURITY-STORED-XSS-RECORD-CONTENT     | Record data cannot reach an HTML sink unescaped      | 3 @spec + 1 @regression  | Covered |
| US-SECURITY-FORWARDED-HOST-TRUST          | Printed address ignores unvouched forwarding headers | 6 @spec + 1 @regression  | Covered |
| US-SECURITY-API-IP-CEILING                | One address cannot drive unlimited session lookups   | 12 @spec + 1 @regression | Covered |
| US-SECURITY-OUTBOUND-SSRF-SURFACES        | Caller-supplied URLs cannot steer server requests    | 5 @spec + 1 @regression  | Covered |
| US-SECURITY-PROTOTYPE-POLLUTION           | A polluted key cannot reach `Object.prototype`       | 5 @spec + 1 @regression  | Covered |
| US-SECURITY-SQL-INJECTION-RECORD-API      | Record-API payloads are stored, never executed       | 6 @spec + 1 @regression  | Covered |
| US-SECURITY-AUTOMATION-ENTRY-POINT-GATES  | Every automation road re-checks trigger and role     | 8 @spec + 1 @regression  | Covered |
| US-SECURITY-AUTOMATION-TEMPLATE-INJECTION | Run data stays a value in URLs, responses and JSON   | 7 @spec + 1 @regression  | Covered |
| US-SECURITY-NETWORK-ACCESS                | Credentials open nothing outside trusted networks    | 6 @spec + 1 @regression  | Covered |
| US-SECURITY-API-IP-CEILING-CLIENT-ADDRESS | The client's address comes from the proxy's header   | 9 @spec + 1 @regression  | Covered |
| **Total**                                 |                                                      | **83 tests** (70 + 13)   |         |

The spec files hold the count of record; recount them there rather than trusting
this table.

---

## Secure-by-Default Transport Posture (shared resolver)

The CSRF, CORS, secure-cookie and SSRF controls are
**secure-by-default** and derive from a single resolver,
`src/infrastructure/process/security-posture.ts`, gated on **transport posture**
rather than the `NODE_ENV` string. Each control carries its own secure default
with a narrow, explicit opt-out.

### Resolver predicates (single source of truth)

| Predicate                        | Meaning                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `isInsecureOptOut()`             | Master relax — `SOVRIUM_ALLOW_INSECURE` is `1` or `true` (any case)                                     |
| `isPrivateOutboundOptIn()`       | `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` is `1` or `true` (any case)                                            |
| `validatePostureFlags(env)`      | the one-line boot refusal for any other non-empty value of either flag, or `undefined`                  |
| `isLoopbackHost(host)`           | host is `localhost` / `127.0.0.0/8` / `::1` (never `0.0.0.0` or `::`)                                   |
| `resolveBindHostname(bindHost?)` | the effective canonical host: `BASE_URL`'s host first, then the bind, then `HOSTNAME`, then `localhost` |
| `isTransportRelaxed()`           | loopback canonical host **OR** master opt-out (drives CSRF + secure-cookie posture)                     |
| `isSsrfRelaxed()`                | opt-out only — independent of bind (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` or master)                         |

### Env-var contract (all secure-by-default, opt-out-never-in)

Both flags are **value-keyed**: `1` or `true` (any case) relaxes, unset or empty is the secure default, and any other value — `0`, `false`, `no` included — refuses to start (DEC-282).

| Var                              | Default     | When set to `1` / `true`                                                    |
| -------------------------------- | ----------- | --------------------------------------------------------------------------- |
| `SOVRIUM_ALLOW_INSECURE`         | secure      | master relax: insecure cookies + CSRF off + SSRF private targets allowed    |
| `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` | SSRF on     | permit private / loopback outbound targets (webhooks, remote schema fetch)  |
| `HOSTNAME` / `BASE_URL`          | `localhost` | bind host / canonical origin — drive transport-relax and the CORS allowlist |

The startup warnings key on the canonical origin, not the socket: the insecure `⚠` line fires when the master flag is accepted and the origin is not loopback; a second `⚠` line names `BASE_URL` and the bind when a non-loopback bind runs with `BASE_URL` unset or loopback.

---

## Cross-feature dependencies

- **Authentication** — CSRF enforcement is part of Better Auth's request
  pipeline; `trustedOrigins` derives from `BASE_URL`, so an external-origin
  `redirectTo` on a password reset is rejected
  (`API-AUTH-REQUEST-PASSWORD-RESET-007`).
- **Environment / transport posture** — the CSRF gate and `useSecureCookies`
  derive from `isTransportRelaxed()` (loopback bind or `SOVRIUM_ALLOW_INSECURE`),
  not `NODE_ENV`; `warnIfInsecureEnv()` warns loudly on a non-loopback insecure
  posture.
- **CLI server logging** — the encryption-key contract
  (`CLI-LOG-WARNINGS-005/006`, `CLI-ZEROCONF-005..009`) stands apart from this
  posture. A missing `SOVRIUM_ENCRYPTION_KEY` is **provisioned**: generated and
  persisted per install, with no opt-out.
