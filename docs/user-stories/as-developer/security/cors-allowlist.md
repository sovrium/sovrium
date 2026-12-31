# Auth CORS Allowlist

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/presentation/api/auth/auth-middleware.ts` (`setupAuthMiddleware`), `src/infrastructure/process/security-posture.ts`, `src/domain/models/process-env/cors.ts` (`SOVRIUM_CORS_ORIGINS`)
> **E2E Specs**: `specs/security/cors-allowlist.spec.ts`

---

## Overview

The `/api/auth/*` routes answer a credentialed cross-origin request only from an
origin on an allowlist. The list is derived from the secure-by-default posture
resolver (see the security README ("Secure-by-Default Transport Posture") for the
full env-var contract).

- The app's own canonical origin (from `BASE_URL`) is allowed.
- Loopback origins are reflected only when the transport posture is relaxed
  (loopback bind), preserving local cross-port DX.
- Any other (foreign) origin gets **no** `Access-Control-Allow-Origin` echo.

A custom front-end hosted on another origin (a static site, a framework app on
its own domain, a dev server on `http://localhost:5173`) can call the data API
once the operator names its origin in the environment variable
`SOVRIUM_CORS_ORIGINS`. Each listed origin may call the records API, the files API
and the sign-in routes with the visitor's session; every other origin, and every
deployment that leaves the variable unset, gets no CORS header.

---

## US-SECURITY-CORS-ALLOWLIST: Auth CORS Does Not Reflect Arbitrary Origins

**As a** developer,
**I want to** have the `/api/auth/*` CORS middleware allowlist origins (the
app's own `BASE_URL` origin, plus loopback only on a relaxed posture) instead of
reflecting any `Origin` back, and to name in an environment variable the other
origins whose browser code may call the data API and the sign-in routes with
the visitor's session,
**so that** a foreign site cannot read credentialed responses from a victim's
browser while a front-end I host on another origin can sign people in and read
and write their records.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                    | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-CORS-001 | A foreign `Origin` is NOT echoed in `Access-Control-Allow-Origin` on `/api/auth/get-session`                                                                                                                                 | ✅     |
| API-SECURITY-CORS-002 | The app's own `BASE_URL` origin IS allowed on `/api/auth/get-session`                                                                                                                                                        | ✅     |
| API-SECURITY-CORS-003 | On a loopback bind, localhost origins are still reflected (dev cross-port DX preserved)                                                                                                                                      | ✅     |
| API-SECURITY-CORS-004 | A records API request from an origin `SOVRIUM_CORS_ORIGINS` names is answered with that origin, credentials allowed and `Vary: Origin`                                                                                       | ✅     |
| API-SECURITY-CORS-005 | A signed-in visitor's request from a listed origin reads their records with the session cookie and carries the listed origin                                                                                                 | ✅     |
| API-SECURITY-CORS-006 | A preflight from a listed origin for a PATCH carrying `content-type` and `x-api-key` is granted with every write method, both headers and a 600-second max age                                                               | ✅     |
| API-SECURITY-CORS-007 | An origin the list does not name gets no `Access-Control-Allow-Origin` on the records API or its preflight, and the same status as a request without an Origin                                                               | ✅     |
| API-SECURITY-CORS-008 | With `SOVRIUM_CORS_ORIGINS` unset, the records API sends no `Access-Control-Allow-Origin` to any origin                                                                                                                      | ✅     |
| API-SECURITY-CORS-009 | A listed origin is also allowed on `/api/auth/get-session`, and a cookie-bearing sign-out from it is not refused on a public deployment                                                                                      | ✅     |
| API-SECURITY-CORS-010 | A listed origin gets no `Access-Control-Allow-Origin` on the operator API `/api/admin/*`, while the files API `/api/buckets/*` answers it                                                                                    | ✅     |
| API-SECURITY-CORS-011 | On a public deployment with a non-empty list, session cookies are issued `SameSite=None` and `Secure`; with the list unset they stay `SameSite=Lax`                                                                          | ✅     |
| API-SECURITY-CORS-012 | On a public deployment with a non-empty list, a cookie-bearing write to the records API from an unlisted Origin is refused 403 before any session lookup, while the same write from a listed origin or with no Origin is not | ✅     |
| API-SECURITY-CORS-013 | A wildcard, a path or a plain-http origin on another host in `SOVRIUM_CORS_ORIGINS` refuses the start with one line naming the variable and the entry                                                                        | ✅     |

### The origin list: decisions

- **Name and value.** `SOVRIUM_CORS_ORIGINS`, beside `SOVRIUM_FRAME_ANCESTORS`
  and sharing its origin grammar: `https://host[:port]`, or `http://localhost`
  / `http://127.0.0.1` with an optional port. Entries are separated by commas,
  spaces or both. Case, one trailing `/` and a default port are ignored, so a
  value pasted from the address bar matches the `Origin` header. No wildcard
  host: a shared hosting domain such as a preview-deployment suffix would trust
  every other customer of that host. No `http://` to a network host: a
  plain-HTTP origin can be impersonated on the path. A refused value stops the
  start with one line naming the variable and the entry; a blank value refuses
  too, so a variable set by mistake never silently means "nobody".
- **Environment, not config.** Which sites may call an instance depends on
  where it is hosted, not on the app: the same config runs behind a production
  front-end and behind a laptop dev server.
- **Routes covered.** `/api/tables/*` (records, views, aggregates, comments,
  search within a table), `/api/buckets/*` (files) and `/api/auth/*`. The
  sign-in routes read the same list in addition to their own rule, because a
  front-end on another origin has to sign people in before it can read their
  records; the list also joins the origins the sign-in routes' origin check
  trusts. The operator API (`/api/admin/*`), the AI, automation, MCP and SCIM
  routes never answer another origin. Realtime channels are not covered here.
- **Answer to a listed origin.** `Access-Control-Allow-Origin` echoes the
  origin (never `*`, which a credentialed request cannot use),
  `Access-Control-Allow-Credentials: true`, `Vary: Origin`. A preflight is
  answered `204` before any session check, for `GET`, `HEAD`, `POST`, `PUT`,
  `PATCH`, `DELETE` and the `Content-Type` and `X-Api-Key` headers, with a
  600-second max age. `Authorization` is not offered: the data API refuses a
  bearer credential by design.
- **Answer to any other origin.** No CORS header and no refusal of its own: the
  browser enforces the denial, the server answers as if no `Origin` was sent.
- **Cookies.** In a secure posture with a non-empty list the session cookie is
  issued `SameSite=None; Secure`, which a front-end on another site needs for
  `credentials: 'include'`. A front-end on a sibling subdomain would manage
  with `SameSite=Lax`, but the common shape is a front-end on its own domain.
  In a relaxed posture the cookie keeps `SameSite=Lax`: browsers drop a
  `SameSite=None` cookie that is not `Secure`, and `http://localhost:5173` to
  `http://localhost:3000` is the same site anyway.
- **The cost of `SameSite=None`, and its guard.** That cookie now travels on
  cross-site requests, which `SameSite=Lax` used to stop for the routes that
  accept a form post or a bodyless `POST`. So, whenever the list is non-empty
  and the posture secure, a state-changing request to the covered routes that
  carries a session cookie and names an `Origin` neither the `BASE_URL` origin
  nor listed is refused with `403` before the session is read, the status the
  sign-in routes' own origin check answers with. A request without an `Origin`
  (a server, a script) is not affected.
- **Default.** Unset, nothing changes: the data API sends no CORS header, the
  sign-in routes keep their rule, the cookie keeps `SameSite=Lax`.

### Implementation References

- **Implementation**: `src/presentation/api/auth/auth-middleware.ts` (`setupAuthMiddleware`)
- **Environment variable**: `src/domain/models/process-env/cors.ts` (`SOVRIUM_CORS_ORIGINS`)
- **Resolver**: `src/infrastructure/process/security-posture.ts`
- **E2E Spec**: `specs/security/cors-allowlist.spec.ts`
- **Posture overview**: `docs/user-stories/as-developer/security/README.md`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (CORS / origin reflection)

---

## Coverage Summary

| User Story                 | Title                                        | Spec Count               | Status                 |
| -------------------------- | -------------------------------------------- | ------------------------ | ---------------------- |
| US-SECURITY-CORS-ALLOWLIST | Auth CORS does not reflect arbitrary origins | 13 @spec + 1 @regression | Complete (13/13 green) |
