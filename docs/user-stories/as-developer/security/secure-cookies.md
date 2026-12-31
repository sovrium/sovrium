# Secure Session Cookies

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/auth/better-auth/auth.ts` (`buildAdvancedConfig`), `src/infrastructure/process/security-posture.ts`
> **E2E Specs**: `specs/security/secure-cookies.spec.ts`

---

## Overview

`useSecureCookies` keys on transport posture: secure cookies are forced **on** for
any non-loopback deployment — the `Secure` cookie attribute prevents the session
cookie from being transmitted over cleartext. On a loopback bind the attribute
is omitted so local `http://localhost` development can still set/read the
cookie. See the security README ("Secure-by-Default Transport Posture") for the full env-var contract.

### Posture flags are read by value, and the warnings follow the public origin

`SOVRIUM_ALLOW_INSECURE` relaxes the posture only when it is `1` or `true` (any
letter case). Empty or absent is the secure default. Any other value — `0`,
`false`, `no`, `yes`, `off` — refuses to start the server with an error naming
the variable, the value it was given and the two accepted values: refusing an
ambiguous value is safer than guessing which reading the operator meant.
`SOVRIUM_ALLOW_PRIVATE_OUTBOUND` follows the same
rule (see `outbound-ssrf-surfaces.md`).

The startup warnings describe the posture the server actually runs, which is
decided by the public origin (`BASE_URL`), not by the socket it binds:

- **Relaxed posture on a public origin** — `SOVRIUM_ALLOW_INSECURE` accepted
  while `BASE_URL` is not a loopback address — prints one `⚠` line naming the
  flag, even when the socket binds loopback behind a reverse proxy
  (API-SECURITY-SECURE-COOKIE-004).
- **No public origin on a public bind** — `BASE_URL` unset while the server
  binds a non-loopback interface — keeps the secure posture and prints one `⚠`
  line naming `BASE_URL`, because the links the server mints (password-reset
  e-mails, short links) fall back to the socket address
  (API-SECURITY-SECURE-COOKIE-003). The loopback-`BASE_URL` case is
  API-SECURITY-CSRF-006.

---

## US-SECURITY-SECURE-COOKIES: Session Cookies Are Secure on a Non-Loopback Bind

**As a** developer,
**I want to** have session cookies carry the `Secure` attribute whenever the
deployment posture is non-loopback (and omit it on loopback so local
`http://localhost` development still works),
**so that** a session cookie is never transmitted over cleartext in production.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                   | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-SECURE-COOKIE-001          | On a non-loopback bind, the session `Set-Cookie` carries the `Secure` attribute                                                                                                                                             | ✅     |
| API-SECURITY-SECURE-COOKIE-002          | On a loopback bind, the session `Set-Cookie` omits `Secure` (local http DX preserved)                                                                                                                                       | ✅     |
| API-SECURITY-SECURE-COOKIE-003          | With no `BASE_URL` and a server bound to every interface (`0.0.0.0`), session cookies stay `Secure` and the startup banner prints exactly one `⚠` line naming `BASE_URL`                                                    | ✅     |
| API-SECURITY-SECURE-COOKIE-004          | Behind a reverse proxy (loopback bind, public `https` `BASE_URL`), `SOVRIUM_ALLOW_INSECURE=1` relaxes the posture and the startup banner prints exactly one `⚠` line naming `SOVRIUM_ALLOW_INSECURE`                        | ✅     |
| API-SECURITY-SECURE-COOKIE-005          | `SOVRIUM_ALLOW_INSECURE` set to `0`, `false` or `no` refuses to start, with one error line naming the variable, the quoted value and the accepted values `1` and `true`                                                     | ✅     |
| API-SECURITY-SECURE-COOKIE-006          | Any other unrecognised `SOVRIUM_ALLOW_INSECURE` value (such as `yes`) refuses to start the same way, while `1` and `true` in any letter case relax the posture                                                              | ✅     |
| API-SECURITY-SECURE-COOKIE-007          | An `AUTH_SECRET` shorter than 32 characters still starts the server, with one startup warning naming `AUTH_SECRET`, `sovrium secret generate auth` and the release that will refuse it; a strong one prints no such warning | ✅     |
| API-SECURITY-SECURE-COOKIE-REGRESSION-2 | Posture flags are value-keyed and the startup warnings follow the public origin                                                                                                                                             | ✅     |

### Implementation References

- **Implementation**: `src/infrastructure/auth/better-auth/auth.ts` (`buildAdvancedConfig` — `useSecureCookies: !isTransportRelaxed()`)
- **Resolver**: `src/infrastructure/process/security-posture.ts`
- **E2E Spec**: `specs/security/secure-cookies.spec.ts`
- **Posture overview**: `docs/user-stories/as-developer/security/README.md`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (secure cookie flags)

---

## Coverage Summary

| User Story                 | Title                                       | Spec Count              | Status  |
| -------------------------- | ------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-SECURE-COOKIES | Session cookies Secure on non-loopback bind | 6 @spec + 2 @regression | Covered |
