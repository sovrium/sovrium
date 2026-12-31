# ADR 051: Framing origins and a preview token for hosted previews

**Status**: Accepted
**Date**: 2026-10-23
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-022 — the admin dashboard is a read-only operational data console](./022-admin-dashboard-operational-data-console.md) (the boundary this ADR keeps) · [ADR-041 — Sovrium Cloud fleet, one systemd unit per app](./041-sovrium-cloud-fleet-systemd-per-app.md) (a preview is its own unit and origin) · [ADR-020 — free self-host, paid hosting](./020-monetization-free-selfhost-paid-hosting.md) (D1: no operator-side gating) · `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Context

A hosted editor shows the owner a preview of their draft app inside its own page. The
preview is a separate instance on a separate origin (ADR-041: one unit per app), so the
editor must FRAME another origin, and the preview has a public hostname that must not
be reachable by anyone else. Two engine rules forbid both today:

- **Framing.** Every response carries an enforced `Content-Security-Policy` with
  `frame-ancestors 'none'` and `X-Frame-Options: DENY`
  (`src/infrastructure/server/middleware/security-headers.ts`). A route may relax the
  pair only to `'self'` (`sameOriginFraming`, same file), for addresses the app's own
  pages frame. Nothing lets an operator name a trusted framing origin.
- **Reachability.** Page `access` rules gate pages, not the records API, `/api/auth/*`,
  static files or the realtime channels, and they need an account on the instance. A
  draft preview must answer `404` to the world without any account.

A reverse-proxy rule could strip the headers and check a cookie, but the engine's own
specs assert the headers, the `__Host-` cookie flow belongs to the app's origin, and a
proxy that every self-hoster must reproduce is not a contract.

This is a **free, generic** pair of switches (ADR-020 D1): any operator can frame their
instance from their own dashboard or hide a staging instance behind a token. Nothing in
it knows about Sovrium Cloud.

## Decision

### D1 — `SOVRIUM_FRAME_ANCESTORS`: the operator names who may frame the instance

- Unset (the default): headers exactly as today.
- Set: a space-separated list of origins (`https://editor.example.com https://other.example`).
  Every response that would have carried the platform default answers
  `frame-ancestors <list>` instead of `'none'` (the other three structural directives
  unchanged) and **omits** `X-Frame-Options`, which cannot express a list.
- A route that set its own, stricter policy keeps it (the signed bucket download stays
  `default-src 'none'`). The `'self'` relaxation of `sameOriginFraming` becomes
  `'self' <list>` on the paths it covers, so the app's own frames keep working.
- **Origin grammar, refused at boot naming the variable and the value**: each entry is
  `https://<host>[:<port>]` (or `http://localhost[:<port>]` / `http://127.0.0.1[:<port>]`
  for development); no path, query or fragment; no wildcard host; no `*`, `'none'`,
  `'self'` or any other keyword; at least one entry. The validation lives with the other
  boot checks (`src/application/use-cases/server/validate-boot-environment.ts`).

### D2 — `SOVRIUM_PREVIEW_TOKEN`: the instance answers only to a bearer of the token

- Unset (the default): no gate, no cookie, no header changes.
- Set: a secret of at least 32 characters (shorter refuses boot, naming the variable,
  never echoing the value). Every request without a valid token answers **`404`** with
  the platform's ordinary not-found body — never `401`/`403`, so the instance reveals
  nothing (S1, anti-enumeration).
- **Admission.** The token arrives once as `?preview=<token>`. A valid token is answered
  with a `302` to the same path and the remaining query without `preview`, setting
  `__Host-sovrium-preview=<token-derived value>; Secure; HttpOnly; SameSite=None; Path=/`.
  `SameSite=None` is required for a cross-origin frame and is only allowed with `Secure`
  and the `__Host-` prefix. A wrong token sets nothing and answers `404`. Comparison is
  constant-time (`crypto.timingSafeEqual` over equal-length digests).
- **Coverage — the gate runs before anything can answer.** It is the first check in the
  request path: before authentication, before static files, before any page-render or
  catalogue cache that can answer from memory, and on every channel the instance serves
  outside ordinary page routes: the records and admin APIs, `/api/auth/*`, server-sent
  events, WebSocket upgrades and other realtime endpoints, `/mcp`, and inbound webhook
  endpoints (which answer `404` on a preview: a draft receives no third-party events).
  The implementation lists every listener entry point (Hono and anything mounted on
  `Bun.serve` beside it) and the specs probe each channel without a token.
- **One exemption**: `GET /api/health` when the SOCKET peer is a loopback address
  (`127.0.0.1`, `::1`) AND the request carries no forwarding header (`Forwarded`,
  `X-Forwarded-For`, `X-Real-IP`), so the unit's own supervisor can probe it. A reverse
  proxy on the same host connects from loopback too, so the socket address alone would
  open the health check to the whole world; the forwarding headers are what tell a
  proxied request apart. Every other health request is gated like everything else.
  And while the gate is on, the exempt health answer is bare liveness: it omits the
  `app` block (the app's name), so even a misrouted probe learns nothing about the
  preview.
- **Never indexed.** Every response carries `X-Robots-Tag: noindex`, every page the
  `<meta name="robots" content="noindex">`, and `/robots.txt` disallows everything
  (`src/application/use-cases/server/robots-content.ts`).
- The boot banner states that the instance is a token-gated preview (never the token).
- The token is a secret: it is never logged, never echoed in an error, and the `?preview=`
  value is stripped from the request line the access log records.

### D3 — The two compose, and each stands alone

Framing without a token is a dashboard embedding a public instance; a token without
framing is a private staging instance opened in its own tab. Together they are a
framed, private preview. Neither variable changes the other's behaviour.

### D4 — The ADR-022 boundary is kept

The token grants READ access to an instance as a visitor would see it. It is not an
account, a role or an admin credential: behind the gate the instance's own
authentication applies unchanged, and the console at `/_admin` still requires its own
sign-in. Nothing here adds a config-mutation transport over HTTP: who mints the token,
writes the draft config and starts the preview unit is the hosting control plane's
business (ADR-041), outside the engine.

## Operator-visible contract

### The two variables, as the hosting manual lists them

| Variable                  | Default                                 | Description                                                                                                                                                                                                                                                                           |
| ------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_FRAME_ANCESTORS` | unset (no other site may frame the app) | Space-separated origins allowed to show the app in a frame, such as `https://editor.example.com`. Each is `https://host` or `https://host:port`, or `http://localhost` / `http://127.0.0.1` with an optional port; no path, no wildcard, no keyword. Any other value refuses to start |
| `SOVRIUM_PREVIEW_TOKEN`   | unset (no gate)                         | A secret of at least 32 characters. Set, the app answers `404` to every request that does not carry it, except a health probe from the machine itself                                                                                                                                 |

Both are read once at start; changing either means a restart. Unset, nothing about the
app's responses, cookies or log changes.

### Framing

- With `SOVRIUM_FRAME_ANCESTORS` set, every response, pages, API answers and static
  files alike, carries `Content-Security-Policy: frame-ancestors <the list>; object-src
'none'; base-uri 'self'; form-action 'self'` and no `X-Frame-Options`. An address the
  app's own pages frame answers `frame-ancestors 'self' <the list>`. A signed bucket
  download keeps its stricter policy. The security-hardening article states the pair and
  the reason `X-Frame-Options` goes away (it cannot name a list).
- A refused value stops the start with one line naming the variable, the offending
  entry and the rule it breaks, for instance
  `SOVRIUM_FRAME_ANCESTORS: "https://editor.example.com/app" is not an origin (no path allowed)`,
  or `SOVRIUM_FRAME_ANCESTORS: "*" is not allowed (name each origin)`. An empty or
  blank value refuses as `SOVRIUM_FRAME_ANCESTORS is set but names no origin`. The
  values are origins, not secrets, so they are echoed.

### The preview token, as a visitor meets it

1. Someone opens any address of the app without the token: `404`, the platform's plain
   not-found page, carrying no app content (an API address gets the not-found body), no
   cookie. A wrong token gives the same answer. Nothing says that a token exists.
2. The owner opens `https://<host>/<path>?preview=<token>`. The app answers with a
   redirect to `https://<host>/<path>` (other query parameters kept, `preview` removed),
   setting a session cookie `__Host-sovrium-preview` (`Secure; HttpOnly; SameSite=None;
Path=/`). The address bar, the history and any link shared from there no longer
   carry the token.
3. From then on the browser is admitted for the life of that cookie: the app behaves as
   it would without the gate, its own sign-in included. `/_admin` still asks for the
   console's own sign-in.
4. Restarting the app with a different token turns every cookie issued for the old one
   away (`404`).

The cookie needs HTTPS. On `http://localhost` a browser accepts `Secure` cookies, so the
flow works in development; on plain HTTP to any other host it does not, and the manual
says so.

**What answers `404` without the token**: every page; static and public files; the
records, admin and every other API under `/api`, `/api/auth/*` included; server-sent
events, WebSocket subscriptions and other realtime channels; `/mcp`; inbound webhook
addresses, so a preview receives no third-party events; `/robots.txt` and the sitemap.

**The one exemption**: `GET /api/health` asked directly from the machine itself (the
connection comes from `127.0.0.1` or `::1` and carries no `Forwarded`,
`X-Forwarded-For` or `X-Real-IP` header), so the unit's own supervisor can probe it. It
answers bare liveness, without the app's name. A request relayed by a proxy, or from any
other address, is gated like the rest.

**Never indexed**: every response carries `X-Robots-Tag: noindex`, every page the
`<meta name="robots" content="noindex">`, and `/robots.txt`, once admitted, disallows
everything.

**Refusal and banner**: a token shorter than 32 characters stops the start with
`SOVRIUM_PREVIEW_TOKEN must be at least 32 characters`; the message never contains the
value or its length. A started preview says in its start-up banner
`Preview: only requests carrying the preview token are answered`, and nothing else
about the token. The token never appears in a log line, an error or the access log,
where a `?preview=` value is written as `?preview=***`.

**With both set**: the owner's page frames the preview at `?preview=<token>`; the
cookie works inside that frame because it is `SameSite=None`. Either variable alone keeps
its own meaning (D3).

## Consequences

- One header computation and one cookie read per request when the variables are set;
  nothing when they are not.
- `X-Frame-Options` disappears on an instance that names framing origins; browsers old
  enough to ignore `frame-ancestors` are not a supported target.
- The gate is a new early middleware with no route knowledge; a channel mounted outside
  Hono is gated where it is mounted, and the coverage specs hold it.

## Documentation and specs

The manual's hosting and hardening articles describe both variables. The criteria are in
`docs/user-stories/as-developer/security/response-headers.md` (`US-SECURITY-RESPONSE-HEADERS`) and
`docs/user-stories/as-developer/security/preview-token.md` (`US-SECURITY-PREVIEW-TOKEN`); their specs
are `specs/security/response-headers.spec.ts` and `specs/security/preview-token.spec.ts`.

## Review

2027-04-23, or when a second framing consumer appears.
