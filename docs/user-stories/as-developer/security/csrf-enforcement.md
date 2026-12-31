# CSRF / Cross-Origin Enforcement

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/auth/better-auth/auth.ts`
> **E2E Specs**: `specs/security/csrf-enforcement.spec.ts`

---

## Overview

Sovrium relies on Better Auth's built-in origin-check middleware for CSRF
protection. A state-changing, cookie-bearing request whose `Origin` is forged
(or stripped entirely) is rejected with `403 Forbidden` — a cross-site forgery
cannot ride a victim's session cookie.

Enforcement is **secure-by-default** and gated on **transport posture**, NOT on
`NODE_ENV`:

- `disableCSRFCheck: isTransportRelaxed()` — the origin check is bypassed ONLY
  when the bind host is loopback OR the master opt-out `SOVRIUM_ALLOW_INSECURE=1`
  is set. On any non-loopback bind (the public-deployment posture) it is active.
- `useSecureCookies: !isTransportRelaxed()` — secure cookies are forced on
  whenever the posture is non-loopback (mirrors the CSRF gate).
- `trustedOrigins` is scoped to the app's own `BASE_URL` origin — **never**
  `'*'`. So Better Auth rejects an external-origin `redirectTo` on
  password-reset (`API-AUTH-REQUEST-PASSWORD-RESET-007`).
- A single resolver, `src/infrastructure/process/security-posture.ts`, owns the
  posture predicates (`isTransportRelaxed`, `isLoopbackHost`,
  `resolveBindHostname`, `isInsecureOptOut`) so every control derives from one
  source of truth rather than scattered `NODE_ENV` checks.

> **Cross-reference (CLI logging — see `docs/user-stories/as-developer/cli/server-logging.md`):**
> the server says nothing about an unset `NODE_ENV` in development, and prints it
> as a structured `⚠` line of the startup banner in production
> (CLI-LOG-WARNINGS-004 / 006). The warning is about logging only: the CSRF gate
> follows the transport posture, whatever `NODE_ENV` says.

---

## US-SECURITY-CSRF-ENFORCEMENT: CSRF / Cross-Origin Enforcement

**As a** developer,
**I want to** have Better Auth's origin-check middleware reject forged and
provenance-stripped cross-origin requests with `403` whenever the deployment is
non-loopback (secure-by-default, gated on transport posture rather than
`NODE_ENV`) and scoped to the app's own `BASE_URL` origin,
**so that** a cross-site request-forgery attack cannot use a victim's session
cookie to perform a state-changing action.

### Enforcement Gate

| Transport posture                                                                                 | `disableCSRFCheck` | Behavior                                                       |
| ------------------------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------- |
| Loopback bind (localhost / 127.0.0.1)                                                             | `true`             | Origin check bypassed — forged `Origin` accepted (local DX)    |
| `SOVRIUM_ALLOW_INSECURE=1` or `true` (master opt-out; any other non-empty value refuses to start) | `true`             | Origin check bypassed — explicit, visible opt-out only         |
| Non-loopback bind (public deployment)                                                             | `false`            | Origin check active — forged / missing `Origin` rejected `403` |

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                              | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-CSRF-001          | On a loopback bind, CSRF is relaxed: a cookie-bearing POST with a forged `Origin` is accepted                                                                                                                                                                                                                                          | ✅     |
| API-SECURITY-CSRF-002          | On a non-loopback bind, a cookie-bearing POST with a forged cross-origin `Origin` is rejected `403`                                                                                                                                                                                                                                    | ✅     |
| API-SECURITY-CSRF-003          | On a non-loopback bind, a cookie-bearing POST with a missing/blanked `Origin` is rejected `403`                                                                                                                                                                                                                                        | ✅     |
| API-SECURITY-CSRF-004          | A `0.0.0.0` bind is a PUBLIC posture: a cookie-bearing POST with a forged `Origin` is rejected `403`                                                                                                                                                                                                                                   | ✅     |
| API-SECURITY-CSRF-REGRESSION   | CSRF enforcement is gated on transport posture: off on loopback (forged accepted), on for a non-loopback bind                                                                                                                                                                                                                          | ✅     |
| API-SECURITY-CSRF-005          | A signed-in create or update sent to the records API as `text/plain` is refused as an unsupported media type (`415`, code `UNSUPPORTED_MEDIA_TYPE`) and writes nothing, while the same request as JSON succeeds                                                                                                                        | ✅     |
| API-SECURITY-CSRF-006          | A server bound to every interface (`0.0.0.0`) while `BASE_URL` names a loopback origin prints exactly one `⚠` startup line naming `BASE_URL` and the bind                                                                                                                                                                              | ✅     |
| API-SECURITY-CSRF-REGRESSION-2 | A loopback `BASE_URL` on a public bind is named at startup                                                                                                                                                                                                                                                                             | ✅     |
| API-SECURITY-CSRF-007          | On a public deployment, a signed-in `POST` with no body outside the sign-in routes is refused `403` when its `Origin` is another site's or the browser marks it `Sec-Fetch-Site: cross-site`, and served from the app's own origin or with neither header                                                                              | ✅     |
| API-SECURITY-CSRF-008          | On a public deployment, a signed-in `multipart/form-data` form submission from another site's `Origin` is refused `403` and stores nothing, while the same submission from the app's own origin is stored                                                                                                                              | ✅     |
| API-SECURITY-CSRF-009          | On a public deployment, a signed-in WebSocket subscription to a table from another site's `Origin` is refused `403` without switching protocols, while one from the app's own origin or with no `Origin` is upgraded                                                                                                                   | ✅     |
| API-SECURITY-CSRF-010          | On a public deployment, a signed-in event-stream subscription to a table from another site's `Origin` is refused `403`, while one from the app's own origin is answered `200`                                                                                                                                                          | ✅     |
| API-SECURITY-CSRF-011          | Behind a declared reverse proxy (`TRUSTED_PROXY_HOPS`) with no `BASE_URL`, on a loopback bind, session cookies are `Secure` and a cookie-bearing request from another site's `Origin` is refused `403`                                                                                                                                 | ✅     |
| API-SECURITY-CSRF-012          | Behind a declared reverse proxy with no `BASE_URL`, a sign-in whose `Origin` is the public address the proxy forwards succeeds; one from another site's `Origin` is refused `403`, and a cookie-bearing sign-out with no `Origin` is refused `403`                                                                                     | ✅     |
| API-SECURITY-CSRF-013          | On a public bind with no proxy and no `BASE_URL`, a request naming a forged `Host` makes no other origin trusted: a sign-in from that origin to the server's real address is refused `403`, one from its own address is served                                                                                                         | ✅     |
| API-SECURITY-CSRF-014          | Behind a declared reverse proxy with `BASE_URL` declared, a sign-in is served only from that origin: one from another host the proxy forwards, or from the `http` form of the declared host, is refused `403`                                                                                                                          | ✅     |
| API-SECURITY-CSRF-015          | On an instance served over `https`, a signed-in request from the `http` form of its own host is refused `403`, on a route outside the sign-in routes and on the sign-in itself, behind a declared proxy with no `BASE_URL` and with `BASE_URL` declared; an origin `SOVRIUM_CORS_ORIGINS` lists is trusted only in the scheme it lists | ✅     |
| API-SECURITY-CSRF-016          | Behind a declared proxy with no `BASE_URL`, the own origin a request is judged against is the forwarded host the declared hops point at: a request from the host the proxy appended is served, one naming an entry further left in the forwarded list is refused `403`                                                                 | ✅     |

### `0.0.0.0` Is A Bind-All, Not A Loopback (API-SECURITY-CSRF-004)

The relaxation in API-SECURITY-CSRF-001 exists for one reason: on a loopback
bind the server is reachable only from the machine it runs on, so a forged
`Origin` costs nothing. That argument holds for `127.0.0.1`, `::1` and
`localhost`. It does **not** hold for `0.0.0.0`.

`0.0.0.0` is the wildcard bind: listen on _every_ interface. It is the
canonical value inside a container and the one every Docker and PaaS guide
prints, so it is the ordinary production posture and sits on the public side of
the line: the origin check is active and session cookies are `Secure`.

The criterion is the same forged-`Origin` `403` that API-SECURITY-CSRF-002
asserts for a named non-loopback host, stated as an equality to -002 so the two
cannot drift apart.

### A Loopback `BASE_URL` On A Public Bind Is Named At Startup (API-SECURITY-CSRF-006)

The posture follows the declared public origin. That is what lets a server
bound to loopback behind a reverse proxy enforce CSRF checks for its public
`https` address — and it is also why a copied local example is dangerous:
`BASE_URL=http://localhost:3000` on a server bound to `0.0.0.0` declares a
loopback origin for a server the whole network can reach, so the CSRF check
and the `Secure` cookie flag stay relaxed. The startup banner names that
disagreement in one `⚠` line carrying `BASE_URL` and the bind, so the operator
sees it on the first boot. The posture itself is unchanged: the fix is to set
`BASE_URL` to the address visitors use.

### JSON Routes Refuse Non-JSON Bodies (API-SECURITY-CSRF-005)

A browser sends a cross-site `POST` labelled `text/plain` without a CORS preflight, and with the visitor's cookies wherever the cookie policy allows. The origin check above guards the authentication routes only, so the records API must not read such a body as JSON: a request to a JSON route whose body is not declared `application/json` is refused with `415 Unsupported Media Type` and the error code `UNSUPPORTED_MEDIA_TYPE` before any handler reads it, on every bind posture.

### Every Route Refuses A State Change From Another Site (API-SECURITY-CSRF-007 to 010)

The origin check above covers the sign-in routes, and the `415` above covers a
JSON route sent a disguised body. This one covers every other route: a `POST`
with no body, a form posted as `multipart/form-data`, a WebSocket handshake and
an event stream.

So on every route outside `/api/auth/*`, a request that carries the session
cookie and either changes state (`POST`, `PUT`, `PATCH`, `DELETE`) or opens a
subscription is refused `403` before any handler runs when its `Origin` is
neither the app's own, an SSO provider's, nor one `SOVRIUM_CORS_ORIGINS`
lists — or, with no `Origin`, when the browser marks it
`Sec-Fetch-Site: cross-site`. A request with neither header is a server or a
script, not a browser, and passes. The check is armed on the same
posture as the sign-in routes' (off on a loopback bind) and keeps the
`415` on a JSON route sent another type.

### Which Origin A Sign-In May Come From (API-SECURITY-CSRF-012 to 014)

Two judges read a sign-in's `Origin`: the cross-site guard in front of every
route, and the auth library's own check behind it. The guard accepts the
request's own origin, the host the request was addressed to (the one a
declared proxy forwards, else `Host`), in every configuration.

- **No `BASE_URL`**: the auth library accepts that same own origin, so a
  browser signs in at the public address its proxy forwards. Another site's
  `Origin` is refused, and so is a cookie-bearing request that names no
  origin.
- **A forged `Host`** is the sender's own request: it makes no origin trusted
  for any other request. A page on that site posting to the server's real
  address is refused.
- **`BASE_URL` declared**: the auth library accepts only the declared origin
  (plus the SSO origins and `SOVRIUM_CORS_ORIGINS`). Another host the proxy
  forwards, or the `http` form of the declared `https` host, is refused; a
  second public host belongs in `SOVRIUM_CORS_ORIGINS`.

### An Origin Is Its Scheme And Its Host (API-SECURITY-CSRF-015 and 016)

The request's own origin is the scheme the instance is served over together
with the host the request was addressed to. The scheme is the declared
`BASE_URL`'s; else the one the declared proxy forwarded; else `https`, since
the check is armed only where session cookies are `Secure`, which a browser
sends over `https` alone. A page on the `http` form of the app's own host is
therefore another origin, on every route and on the sign-in. On a relaxed
posture (a loopback development server, or `SOVRIUM_ALLOW_INSECURE=1`) the
scheme is not compared, since the cookie is not `Secure` there. An origin
`SOVRIUM_CORS_ORIGINS` lists is trusted exactly as written, scheme included.

The forwarded host and scheme are read by the declared hops, the same rule as
the client's address: with `TRUSTED_PROXY_HOPS=N`, the entry `N` from the right
of each forwarded list. A list of one entry is believed whatever `N` is; a
list of two or more entries shorter than `N` makes no forwarded host or scheme
believed.

### How the specs sign the non-loopback posture

The non-loopback posture in the E2E harness is signalled via
`BASE_URL=https://app.example.com` while the socket still binds loopback (the
harness detects startup by matching `http://localhost:` in stdout, and the Bun
bind host is `HOSTNAME || 'localhost'`; setting `HOSTNAME=0.0.0.0` would break
startup detection). Consequently the real socket origin (`http://localhost:PORT`)
never equals the declared `BASE_URL`, so a _same-origin_ authenticated POST
cannot be proven to PASS without modifying the shared server fixture. This does
not weaken the specs: a _forged_ cross-origin probe
(`Origin: https://evil.example.com`) is rejected regardless of which legitimate
origin is trusted, so API-SECURITY-CSRF-002/003 still positively prove
enforcement is active in the non-loopback posture.

### Implementation Notes

- The gate is `advanced: { useSecureCookies: !isTransportRelaxed(), disableCSRFCheck: isTransportRelaxed() }`
  in `createAuthInstance`, where `isTransportRelaxed()` comes from the central
  resolver `src/infrastructure/process/security-posture.ts` (loopback bind OR
  `SOVRIUM_ALLOW_INSECURE=1`).
- `trustedOrigins` is the app's own `BASE_URL` origin — scoped, never `'*'`.
- The loopback API-SECURITY-CSRF-001 spec is the contrasting evidence proving
  the protection is genuinely transport-posture-driven (not always-on or
  always-off).

### Implementation References

- **Auth config**: `src/infrastructure/auth/better-auth/auth.ts`
- **Insecure-env warning**: `src/infrastructure/process/env.ts` (`warnIfInsecureEnv`)
- **Related spec**: `specs/authentication/password-recovery.spec.ts` (`API-AUTH-REQUEST-PASSWORD-RESET-007`)
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (check 2)

---

## Regression Tests

| Spec ID                        | Workflow                                                                              | Status |
| ------------------------------ | ------------------------------------------------------------------------------------- | ------ |
| `API-SECURITY-CSRF-REGRESSION` | Loopback server accepts forged origin; non-loopback server rejects forged and missing | ✅     |

---

## Coverage Summary

| User Story                   | Title                           | Spec Count               | Status  |
| ---------------------------- | ------------------------------- | ------------------------ | ------- |
| US-SECURITY-CSRF-ENFORCEMENT | CSRF / Cross-Origin Enforcement | 16 @spec + 2 @regression | Covered |
| **Total**                    |                                 | **18 tests**             |         |
