# Client Address Behind a Proxy

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/domain/kernel/url/client-ip.ts` (the pure rule), `src/presentation/api/middleware/client-ip.ts` (the request reader), `src/domain/models/process-env/proxy.ts` (`TRUSTED_PROXY_HOPS`, and `TRUSTED_CLIENT_IP_HEADER` beside it)
> **E2E Specs**: `specs/security/api-ip-ceiling-client-address.spec.ts`

---

## Overview

Every per-address limit, every address rule and every stored address reads the
client's address through one reader. Bound straight to a port, the client is
whoever opened the connection. Behind a reverse proxy every connection comes
from the proxy, and the client's address travels in a header the proxy writes.

`TRUSTED_PROXY_HOPS` says how many proxies stand in front of the server; the
server then reads the `X-Forwarded-For` entry that many hops from the right,
the one entry the operator's own proxy appended. A proxy that writes the
client's address into a single-value header instead (`CF-Connecting-IP`,
`X-Real-IP`, `Fly-Client-IP`) is named in `TRUSTED_CLIENT_IP_HEADER`, and that
header then replaces the chain. Any other case reads the connection's own
address. The decision, the comparison with nginx, Caddy, Express, Traefik and
Nextcloud, and every sentence the server prints are in DEC-1471.

---

## US-SECURITY-API-IP-CEILING-CLIENT-ADDRESS: The Client's Address Comes Only From the Header the Operator's Proxy Writes

**As a** developer,
**I want to** have the server read a client's address only from the header my
reverse proxy writes, declared by me,
**so that** per-address limits, address rules and recorded addresses count the
people behind my proxy apart, and count every other request on the connection
it arrived on.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                | Status |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-CLIENT-ADDRESS-001        | With one declared proxy, no header named, and no `X-Forwarded-For`, a request is counted on the connection's address: a different `X-Real-IP` or `CF-Connecting-IP` on every request shares one per-address budget                                                                       | ✅     |
| API-SECURITY-CLIENT-ADDRESS-002        | With two declared proxies and an `X-Forwarded-For` of one entry, a request is counted on the connection's address, whatever `X-Real-IP` it carries                                                                                                                                       | ✅     |
| API-SECURITY-CLIENT-ADDRESS-003        | With `TRUSTED_CLIENT_IP_HEADER=CF-Connecting-IP` behind one declared proxy, that header is the address: two values keep two budgets, and a changing `X-Forwarded-For` beside one fixed value shares one                                                                                  | ✅     |
| API-SECURITY-CLIENT-ADDRESS-004        | With a header named, a request where it is missing, holds a list, or holds something other than an address is counted on the connection's address, and its `X-Forwarded-For` is not read                                                                                                 | ✅     |
| API-SECURITY-CLIENT-ADDRESS-005        | `TRUSTED_CLIENT_IP_HEADER` without `TRUSTED_PROXY_HOPS`, a value that is not one header name, and `X-Forwarded-For` or `Forwarded` as its value each refuse to start the server, naming the variable                                                                                     | ✅     |
| API-SECURITY-CLIENT-ADDRESS-006        | With a declared proxy and no header named, the first request carrying `X-Real-IP` with a shorter `X-Forwarded-For` writes one warning naming `TRUSTED_CLIENT_IP_HEADER=X-Real-IP`, however many such requests arrive                                                                     | ✅     |
| API-SECURITY-CLIENT-ADDRESS-007        | A forwarded value that is not an address (`unknown`, a host name, a zone id) is not believed: the request is counted on the connection's address                                                                                                                                         | ✅     |
| API-SECURITY-CLIENT-ADDRESS-008        | An address written with a port or in brackets is the address itself: `198.51.100.7:51234` and `198.51.100.7:51235` share one budget, and so do `[2001:db8::7]:443` and `2001:db8::7`                                                                                                     | ✅     |
| API-SECURITY-CLIENT-ADDRESS-009        | With no proxy declared, the address recorded for a new session is the connection's own, never an `X-Forwarded-For` value the sign-in request carried                                                                                                                                     | ✅     |
| API-SECURITY-CLIENT-ADDRESS-010        | With no proxy declared, requests that carry a body are counted on their own connection address, so two clients posting from two addresses each keep their own budget. Where no second address of the machine answers, the E2E case skips visibly and the listener unit test is the proof | ✅     |
| API-SECURITY-CLIENT-ADDRESS-REGRESSION | The client's address comes only from the header the operator's proxy writes                                                                                                                                                                                                              | ✅     |

### What every consumer reads (unit contracts)

The behaviour above is the reader's. The contracts that keep every consumer on
it are unit tests, written with the implementation:

- **The table.** The pure rule in `src/domain/kernel/url/client-ip.ts` is driven
  by one table of cases covering every row of DEC-1471 point 1 and every shape
  of point 2 (IPv4, IPv6 compressed and full, IPv4-mapped, a port, brackets with
  and without a port, a zone id, `unknown`, `_hidden`, a blank value, a list in
  the named header, 65 and 257 characters, a chain of exactly, more and fewer
  entries than the hops, the header named beside a changing chain). Each case
  asserts both readings: the client address and the vouched address.
- **The census.** Outside the two client-address modules, no file under `src/`
  (tests and generated files aside) names `x-forwarded-for`, `x-real-ip`,
  `cf-connecting-ip` or `forwarded` as a header to read, and no file asks the
  connection for an address. The three files that keep a list of forwarding
  headers (the in-process request, the page tier's internal data fetch, the
  preview gate's health exemption) import the names, the named header included.
  The test reads the tree, so a new consumer that reads a header itself fails it.
- **The env.** The decoder of `TRUSTED_CLIENT_IP_HEADER` accepts and refuses
  exactly the values of DEC-1471 point 3 and the combination of point 4, with
  the sentences written there.
- **The auth library.** It reads a session's address only from the header the
  engine writes on every request it hands it (`x-sovrium-client-address`, the
  client's copy deleted first).
- **The country gate.** With a declared proxy, a form with a country rule reads
  the vouched address only, and a request with none finds the form closed; the
  server-side unit test of the gate drives both cases.
- **The warnings.** Each of the three sentences of DEC-1471 point 5 is written
  once per process, asserted on the logger.

### Consumers of the address (DEC-1471 point 6)

- **The client address** (vouched, else the connection's): every per-address
  limit and ceiling, the network rules (`auth.networkAccess`, the OAuth
  caller's standing, `SOVRIUM_CONSOLE_ALLOWED_NETWORKS`), the address handed to
  the auth library and its security events, the stored address of a form
  submission, a draft, an access link, a webhook delivery and an automation's
  `{{trigger.data.ip}}`, analytics and short-link clicks.
- **The vouched address** (none when no proxy or named header supplied one): the
  session binding of the API and of the page tier, the evidence of a signature,
  and the form country gate.

### Implementation References

- **Pure rule**: `src/domain/kernel/url/client-ip.ts`: `resolveTrustedForwardedIp` takes the value of the header `TRUSTED_CLIENT_IP_HEADER` names, and judges the selected value by DEC-1471 point 2.
- **Request reader**: `src/presentation/api/middleware/client-ip.ts`: decodes the header name once, beside `trustedProxyHops`, and writes the three warnings.
- **Env**: `src/domain/models/process-env/proxy.ts`: `TRUSTED_CLIENT_IP_HEADER`, decoded and refused at boot with `TRUSTED_PROXY_HOPS` (`validateBootEnvironment`, `src/application/use-cases/server/start-server.ts`).
- **Every other reader of the address, through the same module**: `src/infrastructure/server/hono-auth-context.ts` (page session binding), `src/presentation/api/forms/form-visitor-gate.ts` (country gate), the auth library's own reading (`buildAdvancedConfig`, `src/infrastructure/auth/better-auth/auth.ts`, plus the stamp in `src/presentation/api/middleware/account-gate.ts`, on every `/api/auth/*` request).
- **Header lists**: `src/infrastructure/server/self-request-handler.ts`, `src/infrastructure/server/middleware/preview-gate.ts`. A render read keeps no list of its own: `src/presentation/api/runtime/caller-read-dispatch.ts` relays the page request's own headers and the listener's peer.
- **A sibling spec**: `API-AUTH-RATE-008` (`specs/authentication/security-enforcement.spec.ts`) names the two clients behind the proxy through `X-Forwarded-For`.
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Coverage Summary

| User Story                                | Title                                                                       | Spec Count              | Status  |
| ----------------------------------------- | --------------------------------------------------------------------------- | ----------------------- | ------- |
| US-SECURITY-API-IP-CEILING-CLIENT-ADDRESS | The client's address comes only from the header the operator's proxy writes | 9 @spec + 1 @regression | Covered |
