# Forwarded-Host Trust

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/domain/kernel/url/request-base-url.ts` (`resolveRequestBaseUrl`), `src/domain/models/process-env/proxy.ts` (`TRUSTED_PROXY_HOPS`)
> **E2E Specs**: `specs/security/forwarded-host-trust.spec.ts`

---

## Overview

When `BASE_URL` is unset, an instance derives the address it prints from the
request: a page's `$app.origin`, the absolute `og:image` of a page whose sharing
image is a site path, the `<loc>` entries of the live sitemap. That address is
the `Host` the request was addressed to, unless the operator declared a proxy.

`TRUSTED_PROXY_HOPS` already decides whether `X-Forwarded-For` is believed:
default `0`, no proxy declared, no forwarding header trusted. The forwarded host
and scheme answer to the same switch.

---

## US-SECURITY-FORWARDED-HOST-TRUST: The Address an Instance Prints Ignores Forwarding Headers No Declared Proxy Wrote

**As a** developer,
**I want to** have my instance believe `X-Forwarded-Host` and `X-Forwarded-Proto`
only when I have declared a reverse proxy in front of it,
**so that** no caller can make my pages, sharing images or sitemap advertise a
domain of their choosing — and no shared cache can keep that answer for my
visitors.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-FORWARDED-HOST-001 | With neither `BASE_URL` nor `TRUSTED_PROXY_HOPS` set, a page printing `$app.origin` shows the `Host` the request was addressed to, over `http`, whatever `X-Forwarded-Host` and `X-Forwarded-Proto` claim                                                                                                                                                                                                                           | ✅     |
| API-SECURITY-FORWARDED-HOST-002 | With no trusted proxy, a cacheable page whose sharing image is a site path makes `og:image` absolute on the `Host` the request was addressed to, never on `X-Forwarded-Host`                                                                                                                                                                                                                                                        | ✅     |
| API-SECURITY-FORWARDED-HOST-003 | With no trusted proxy, the live sitemap's `<loc>` entries name the `Host` the request was addressed to, never `X-Forwarded-Host`                                                                                                                                                                                                                                                                                                    | ✅     |
| API-SECURITY-FORWARDED-HOST-004 | With `TRUSTED_PROXY_HOPS` set to at least `1`, the forwarded host and scheme are honoured, so an instance behind a reverse proxy still prints its public address                                                                                                                                                                                                                                                                    | ✅     |
| API-SECURITY-FORWARDED-HOST-005 | A request whose `Host` is not a host name — a path, markup or userinfo — is refused with `400` on every route, never answered `500`, and nothing of the value is echoed                                                                                                                                                                                                                                                             | ✅     |
| API-SECURITY-FORWARDED-HOST-006 | A request that sends no `Host` header (an HTTP/1.0 client) is answered as it would be with a correct `Host`, never `500`                                                                                                                                                                                                                                                                                                            | ✅     |
| API-SECURITY-FORWARDED-HOST-007 | A server on a loopback bind with no `BASE_URL` and no `TRUSTED_PROXY_HOPS` answers `404` to a request addressed to any other host name, and serves `localhost`, `127.0.0.1`, `[::1]`, the name it is bound to and any `*.localhost` name; with a proxy declared or `BASE_URL` set, the public name is served                                                                                                                        | ✅     |
| API-SECURITY-FORWARDED-HOST-008 | A loopback server with no `BASE_URL` that receives a request for another host name, or one forwarded over `https`, writes one warning naming `BASE_URL` and `TRUSTED_PROXY_HOPS` to its log, however many such requests arrive                                                                                                                                                                                                      | ✅     |
| API-SECURITY-FORWARDED-HOST-009 | With no `BASE_URL`, `robots.txt` and the sitemap are answered `Cache-Control: no-store` and `Vary: Host`, so no shared cache serves one host the addresses of another; with `BASE_URL` set they name only it and stay cacheable                                                                                                                                                                                                     | ✅     |
| API-SECURITY-FORWARDED-HOST-010 | With `TRUSTED_PROXY_HOPS` set to `N`, the forwarded host and scheme are the entries `N` from the right of their lists, repeated header lines read as one list; a list of one entry is believed whatever `N` is; a list of two or more entries shorter than `N` makes no forwarded host or scheme believed, and the address printed is the `Host` over `http`                                                                        | ✅     |
| API-SECURITY-FORWARDED-HOST-011 | On an instance that answers any host (behind a declared proxy, or bound beyond loopback) with no `BASE_URL`, a public page, a feed and a hosted form page (`/forms/<name>`) that print the request's own address are answered `Cache-Control: private` with `Vary` naming `Host` and `X-Forwarded-Host`, and a page served under one host never carries another host's address; with `BASE_URL` declared their caching is unchanged | ✅     |

### A Local Server Answers Only Its Own Names (API-SECURITY-FORWARDED-HOST-007 to 009)

A browser on the operator's machine can be made to reach a local server under a
name another site controls: that name first resolves to the other site's
server, then to `127.0.0.1`, and the page — still on the other site's origin —
reads the local server's answers as its own. Every name such a page can use is
one the local server was never meant to serve. So a server bound to loopback,
with no `BASE_URL` and no declared proxy, answers `404` to any `Host` outside
`localhost`, `127.0.0.1`, `[::1]`, the name it is bound to and the `.localhost`
zone (which browsers resolve to the machine itself). Declaring the public
origin in `BASE_URL`, or the proxy in `TRUSTED_PROXY_HOPS`, lifts the check,
since the operator has then said which name the server answers to.

A loopback server that receives another name, or `X-Forwarded-Proto: https`,
is almost certainly behind a proxy nobody declared; it says so once in its log,
naming both variables. And while no `BASE_URL` is set, `robots.txt` and the
sitemap print whichever host they were asked under, so they are sent
`no-store` with `Vary: Host` rather than left for a shared cache to keep.

### Which Forwarded Entry Is Believed (API-SECURITY-FORWARDED-HOST-010)

A proxy appends to `X-Forwarded-Host` and `X-Forwarded-Proto` the way it
appends to `X-Forwarded-For`, so the three are read by one rule: with
`TRUSTED_PROXY_HOPS=N`, the entry `N` from the right is the one the outermost
declared proxy wrote. Anything left of it came from the browser. Most proxies
set these two headers to one value instead of appending, so a list of one entry
is believed whatever `N` is. A list of two or more entries shorter than `N`
believes nothing (DEC-1796 point 1 and its amendment).

### A Page That Prints Its Own Address Is Not Shared (API-SECURITY-FORWARDED-HOST-011)

With no `BASE_URL`, a page's `og:image`, `$app.origin` and a feed's links name
the host the request was addressed to, and a hosted form page (`/forms/<name>`)
draws on the same address. On an instance that answers any host
(behind a declared proxy, or bound beyond loopback), such a response is
`private`, keeping its own freshness, and says `Vary: Host, X-Forwarded-Host`,
so a shared cache never serves one host's copy to another. A strictly local
server answers only its own local names and keeps its caching. With `BASE_URL`
declared every address is the declared one and the page keeps its public
caching (DEC-1797).

### Implementation References

- **Resolver**: `src/domain/kernel/url/request-base-url.ts` — `resolveRequestBaseUrl` reads both forwarding headers only when `parseTrustedProxyHops()` is at least `1` (the switch `src/domain/kernel/url/client-ip.ts` and `src/infrastructure/server/hono-auth-context.ts` use for `X-Forwarded-For`); with `0`, it uses `Host` and the request's own scheme. `BASE_URL` keeps precedence over both.
- **Same gate**: `src/presentation/api/pages/seo-routes.ts` (`resolveLlmsBaseUrl`, the absolute links of `/llms.txt`) and `src/infrastructure/server/middleware/host-redirect.ts` (the legacy-host redirect, DEC-215 point 7, `CLI-STARTING-SERVER-LEGACY-REDIRECT-006`).
- **Specs behind a proxy**: `APP-PAGES-APP-VARS-006`, `CLI-SERVE-STATIC-013`, `CLI-SERVE-STATIC-023` (and their regressions) and `specs/cli/starting-server/legacy-host-redirect.spec.ts` boot with `TRUSTED_PROXY_HOPS: '1'`.
- **A malformed `Host` (005)**: DEC-215 point 5. The listener (`src/infrastructure/server/bun-listener.ts`) refuses the request before the router sees it, with a bare `400`, when a `Host` is present and `confineHost` (`src/domain/kernel/url/request-base-url.ts`) rejects it (RFC 9112 §3.2 requires `400` for an invalid `Host`).
- **Env contract**: `src/domain/models/process-env/proxy.ts` (`TRUSTED_PROXY_HOPS`); its manual entry is `src/cli/commands/env-vars.docs.md`.
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Coverage Summary

| User Story                       | Title                                                                    | Spec Count               | Status  |
| -------------------------------- | ------------------------------------------------------------------------ | ------------------------ | ------- |
| US-SECURITY-FORWARDED-HOST-TRUST | The address an instance prints ignores forwarding headers no proxy wrote | 11 @spec + 1 @regression | Covered |
