# Private Previews Behind a Token

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Decision**: ADR-051 (framing origins and a preview token), D2–D4; DEC-883
> **E2E Specs**: `specs/security/preview-token.spec.ts`
> **Origin**: a hosted editor that shows an app before it is published (generic switch)

---

## Overview

A hosted editor shows its owner a live preview of a draft app on a separate instance, and that instance has a public hostname. Page `access` rules gate pages, not the API, the auth endpoints, static files or the realtime channels, and they need an account on the instance. A reverse-proxy rule could hide the instance, but the engine's own headers and its `__Host-` cookie flow belong to the app's origin, and a proxy every self-hoster must reproduce is not a contract.

`SOVRIUM_PREVIEW_TOKEN` is the engine's own gate: free, generic, inert when unset. Any operator can keep a staging instance private with it; nothing in it knows about a hosting product. It pairs with `SOVRIUM_FRAME_ANCESTORS` ([response-headers.md](response-headers.md), 010–012), which lets an editor on another origin frame the preview.

## US-SECURITY-PREVIEW-TOKEN: Preview token

**As a** developer running a staging or preview instance of an app,
**I want to** make the instance answer only to people who bring a secret token, on every channel it serves,
**so that** a draft that is reachable on the internet is visible to its owner and to nobody else, without an account on the instance or a proxy in front of it.

### How it behaves

| Situation                                  | Answer                                                                                                                                                                                                                         |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unset (the default)                        | No gate, no cookie, no header change                                                                                                                                                                                           |
| Set, shorter than 32 characters            | The start is refused: `SOVRIUM_PREVIEW_TOKEN must be at least 32 characters` — never the value, never its length                                                                                                               |
| A request without a valid token or cookie  | `404` with the ordinary not-found body, no cookie — never `401` or `403`: nothing says a token exists                                                                                                                          |
| `?preview=<token>` on any address          | `302` to the same address without `preview` (other parameters kept), setting `__Host-sovrium-preview=<value derived from the token>; Secure; HttpOnly; SameSite=None; Path=/`; the comparison is constant-time                 |
| The cookie                                 | The app answers as without the gate; its own sign-in and permissions apply; `/_admin` asks for the console's own sign-in                                                                                                       |
| Every channel beside pages                 | `404` without the cookie: static and public files, `/api/*` (`/api/auth/*` included), WebSocket upgrades, realtime and event streams, `/mcp`, inbound webhooks (a draft receives no third-party events), `robots.txt`, sitemap |
| `GET /api/health` from `127.0.0.1` / `::1` | Answered without a token only when no `Forwarded`, `X-Forwarded-For` or `X-Real-IP` header is present, and then as bare liveness, without the app's name                                                                       |
| Indexing                                   | Every response carries `X-Robots-Tag: noindex`, every page `<meta name="robots" content="noindex">`, and an admitted `robots.txt` disallows everything                                                                         |
| Logs                                       | The banner says `Preview: only requests carrying the preview token are answered`; the token never appears in a log line or an error, and the access log writes `?preview=***`                                                  |

The gate is the first check in the request path: before authentication, before static files, before any page or catalogue cache that can answer from memory. A channel mounted outside the web framework is gated where it is mounted.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                              | Status |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-SECURITY-PREVIEW-TOKEN-001        | Without a token the home page answers 404 with the ordinary not-found body and sets no cookie                                                                                                          | ✅     |
| API-SECURITY-PREVIEW-TOKEN-002        | Opening an address with the token redirects to the same address without it and sets the Secure HttpOnly SameSite=None preview cookie, which then opens the home page                                   | ✅     |
| API-SECURITY-PREVIEW-TOKEN-003        | A wrong token answers 404 with no cookie on the home page, the records API and the sign-in endpoint                                                                                                    | ✅     |
| API-SECURITY-PREVIEW-TOKEN-004        | Without the cookie robots.txt, the sitemap, a realtime upgrade, a realtime channel, an event stream, /mcp, an inbound webhook and an admin API all answer 404, and the webhook automation does not run | ✅     |
| API-SECURITY-PREVIEW-TOKEN-005        | The health check answers bare liveness without a token from the loopback address, and 404 once a forwarding header says a proxy relayed it                                                             | ✅     |
| API-SECURITY-PREVIEW-TOKEN-006        | An admitted page carries the robots noindex meta and the X-Robots-Tag header, and an admitted robots.txt disallows everything                                                                          | ✅     |
| API-SECURITY-PREVIEW-TOKEN-007        | A page rendered once for an admitted visitor still answers 404 to a request without the cookie                                                                                                         | ✅     |
| API-SECURITY-PREVIEW-TOKEN-008        | Admitted, the console still asks for its own sign-in and the records API still applies the app's own permissions                                                                                       | ✅     |
| API-SECURITY-PREVIEW-TOKEN-009        | A token of 31 characters refuses to start naming the variable, and the output contains neither the token nor its length                                                                                | ✅     |
| API-SECURITY-PREVIEW-TOKEN-010        | Over a full admission the server output never contains the token, and the start-up banner says the instance is a preview                                                                               | ✅     |
| API-SECURITY-PREVIEW-TOKEN-011        | With both variables set the admitted page carries the framing list                                                                                                                                     | ✅     |
| API-SECURITY-PREVIEW-TOKEN-012        | A refused request on an app with its own /404 page answers the platform's plain not-found page, carrying neither the app's data nor its analytics beacon                                               | ✅     |
| API-SECURITY-PREVIEW-TOKEN-013        | Admitting an address whose path starts with two slashes redirects to the root of the site, never to another host                                                                                       | ✅     |
| API-SECURITY-PREVIEW-TOKEN-REGRESSION | A token-gated preview hides every channel from a stranger and opens as the app to the owner who brings the token                                                                                       | ✅     |

### Not covered by E2E

- "A request from any address other than loopback is gated" cannot be driven from a loopback test client; the gate's address predicate holds it in a unit test (with the forwarding-header rule).
- Restarting with a different token turns old cookies away (ADR-051, visitor flow step 4): a unit test on the cookie derivation holds it, since the value is derived from the token.

### Implementation References

- **Variables and refusal sentences**: `src/domain/models/process-env/preview.ts` (`parsePreviewEnvConfig`, `previewTokenRefusal`, `parseFrameAncestors`)
- **Gate**: `src/infrastructure/server/middleware/preview-gate.ts`, mounted first, ahead of the request guards

---

## Coverage Summary

| User Story                | Title         | Spec Count               | Status  |
| ------------------------- | ------------- | ------------------------ | ------- |
| US-SECURITY-PREVIEW-TOKEN | Preview token | 13 @spec + 1 @regression | Covered |
| **Total**                 |               | **14 tests**             |         |
