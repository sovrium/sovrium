# Hardened HTTP Security Headers

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/infrastructure/server/middleware/security-headers.ts`
> **E2E Specs**: `specs/security/response-headers.spec.ts`

---

## Overview

Every HTTP response Sovrium emits — page, API, static asset, or 404 — carries a
hardened set of security response headers. They are applied in code via Hono's
`secureHeaders` middleware registered as the **first** `*` middleware, so the
header set runs before route matching and covers error responses too. Emitting
the headers in code means the guarantee holds even for a self-hosted deploy with
no reverse proxy attached.

The Content-Security-Policy is **enforced** and deliberately structural: it
carries `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and
`form-action 'self'`, the directives that never touch inline content. Rendered
pages carry inline `<script>` and `<style>`, so `default-src`, `script-src` and
`style-src` are not part of it. No report-only header is sent: with no reporting
sink it would collect nothing. A spec locks this shape in.

---

## US-SECURITY-RESPONSE-HEADERS: Hardened HTTP Security Headers

**As a** developer,
**I want to** have every HTTP response carry a hardened security-header set
(HSTS, anti-sniffing, anti-clickjacking, Referrer-Policy, cross-origin
isolation, Permissions-Policy, and a structural enforced CSP) applied platform-wide in
code,
**so that** browsers enforce defense-in-depth protections on every page and API
response without per-app configuration or a reverse proxy.

### Header Contract

| Header                                | Value / behavior                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Strict-Transport-Security`           | `max-age=31536000; includeSubDomains` (1-year HSTS, covers subdomains)                                                              |
| `X-Content-Type-Options`              | `nosniff` (disables MIME sniffing)                                                                                                  |
| `X-Frame-Options`                     | `SAMEORIGIN` / `DENY` (anti-clickjacking, Hono default)                                                                             |
| `Referrer-Policy`                     | `strict-origin-when-cross-origin`                                                                                                   |
| `Cross-Origin-Opener-Policy`          | `same-origin`                                                                                                                       |
| `Cross-Origin-Resource-Policy`        | `same-origin`                                                                                                                       |
| `Permissions-Policy`                  | `camera/microphone/geolocation/payment/usb/accelerometer/...` all denied; `microphone=(self)` only on a page that draws a recorder  |
| `Content-Security-Policy` (enforced)  | `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`; no `default-src`, `script-src`, `style-src` |
| `Content-Security-Policy-Report-Only` | **Absent**: a report-only policy with no reporting sink collects nothing                                                            |

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                     | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-HEADERS-001        | `Strict-Transport-Security` pins a 1-year `max-age` with `includeSubDomains`                                                                                                                                  | ✅     |
| API-SECURITY-HEADERS-002        | `X-Content-Type-Options: nosniff` disables MIME sniffing                                                                                                                                                      | ✅     |
| API-SECURITY-HEADERS-003        | `X-Frame-Options` blocks framing (`SAMEORIGIN`/`DENY`) against clickjacking                                                                                                                                   | ✅     |
| API-SECURITY-HEADERS-004        | `Referrer-Policy` is `strict-origin-when-cross-origin`                                                                                                                                                        | ✅     |
| API-SECURITY-HEADERS-005        | COOP and CORP are both `same-origin` (cross-origin isolation)                                                                                                                                                 | ✅     |
| API-SECURITY-HEADERS-006        | `Permissions-Policy` denies camera, microphone, geolocation, payment, usb                                                                                                                                     | ✅     |
| API-SECURITY-HEADERS-007        | An enforced CSP carries `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'` and `form-action 'self'`, omits `default-src`, `script-src` and `style-src`, and no report-only CSP is sent          | ✅     |
| API-SECURITY-HEADERS-008        | A page or form that draws a recorder grants `microphone=(self)` while camera and geolocation stay denied; a plain page on the same app keeps `microphone=()`                                                  | ✅     |
| API-SECURITY-HEADERS-009        | Record data that spells the old marker attribute does not grant the microphone: the page keeps `microphone=()`                                                                                                | ✅     |
| API-SECURITY-HEADERS-010        | With two framing origins named, a page, an API answer and a static file each carry frame-ancestors with both origins, the other directives unchanged, and no X-Frame-Options                                  | ✅     |
| API-SECURITY-HEADERS-011        | With framing origins named, an address a page frames answers frame-ancestors 'self' plus the list, and a signed bucket download keeps default-src 'none'                                                      | ✅     |
| API-SECURITY-HEADERS-012        | A framing value with a path, a wildcard host, a star, a keyword, an http origin other than localhost, or nothing at all refuses to start, naming the variable and the entry                                   | ✅     |
| API-SECURITY-HEADERS-013        | Inside the desktop app, a page's frame-src allows the page itself, the YouTube and Vimeo players the engine draws and the https sites the app's own frames name, and no wildcard, other site or local address | ✅     |
| API-SECURITY-HEADERS-REGRESSION | Full hardened header set present on a 200 API response **and** on a 404 (platform-wide coverage)                                                                                                              | ✅     |

### Operator-named framing origins (010–012)

`SOVRIUM_FRAME_ANCESTORS` (unset by default) names the origins allowed to show the app in a frame. Set, every response that would carry the platform default answers `frame-ancestors <list>` instead of `'none'`, keeps `object-src 'none'; base-uri 'self'; form-action 'self'`, and omits `X-Frame-Options`, which cannot express a list. An address one of the app's own pages frames answers `frame-ancestors 'self' <list>`; a route with its own stricter policy (the signed bucket download, `default-src 'none'`) keeps it. A value that is not a list of origins refuses to start with one line naming the variable and the entry. The private-preview gate that pairs with it is [preview-token.md](preview-token.md).

### Frames inside the desktop app (013)

When the desktop app runs the engine, a page's `frame-src` is `'self'` plus the video players the engine draws (`https://www.youtube.com`, `https://www.youtube-nocookie.com`, `https://player.vimeo.com`), the `https` origins of the addresses the config's iframe components name, and the storage's public origin for previews. It never names an `http` or local address and never a wildcard, so a page in the desktop window shows its film and its map and frames nothing else.

### Implementation Notes

- The header set is defined once in `securityHeaders` (a `secureHeaders(...)`
  instance) and registered as the first `*` middleware in
  `src/infrastructure/server/server.ts`.
- HSTS is emitted unconditionally even over plain HTTP — browsers ignore it on
  an `http://` connection, but a TLS-terminating proxy forwards exactly the
  header value the server produces. The E2E harness serves over
  `http://localhost`, so the specs assert the emitted value.
- The microphone is the one feature a response can re-open, and only for its
  own origin: `microphone=(self)` replaces `microphone=()` when the matched
  page draws a recorder — an `ai-chat` with `voiceInput`, or a form or dialog
  embedding a `formRef` form whose field declares `recordAudio` — and on the
  standalone `/forms/:name` route of such a form. The decision is read from the
  CONFIG, never from the rendered HTML, so a record value that happens to spell
  a marker attribute cannot unlock the microphone (009).
- The CSP directives are the same set a reverse proxy in front of the instance may
  set, so the in-code layer and an ingress layer can agree.

### Implementation References

- **Middleware**: `src/infrastructure/server/middleware/security-headers.ts`
- **Registration**: `src/infrastructure/server/server.ts`
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md` (check 2)

---

## Regression Tests

| Spec ID                           | Workflow                                                        | Status |
| --------------------------------- | --------------------------------------------------------------- | ------ |
| `API-SECURITY-HEADERS-REGRESSION` | Hardened header set verified on a 200 API response and on a 404 | ✅     |

---

## Coverage Summary

| User Story                   | Title                          | Spec Count               | Status  |
| ---------------------------- | ------------------------------ | ------------------------ | ------- |
| US-SECURITY-RESPONSE-HEADERS | Hardened HTTP Security Headers | 12 @spec + 1 @regression | Covered |
| **Total**                    |                                | **13 tests**             |         |
