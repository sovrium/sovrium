# Environment Variables: Public Access

> Let your own sites frame the app or its forms, keep a staging instance behind a token, preview draft languages, call the API from another origin, and redirect a retired hostname.

Each of these opens or closes one door to the app from outside. All are read once at start, so a change needs a restart. Unset, nothing changes.

```bash
SOVRIUM_PREVIEW_TOKEN=<at least 32 random characters>
SOVRIUM_CORS_ORIGINS=https://app.example.com,http://localhost:5173
```

## Framing and private previews

| Variable                        | Default                                           | Description                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_FRAME_ANCESTORS`       | unset (no other site may frame the app)           | Space-separated origins allowed to show the app in a frame, such as `https://editor.example.com`. Each is `https://host` or `https://host:port`, or `http://localhost` / `http://127.0.0.1` with an optional port                                                                                                                                                                                                             |
| `SOVRIUM_FORM_EMBED_ORIGINS`    | unset (no site may frame a form)                  | Space-separated origins allowed to open a form declaring `embed.enabled` from `/forms/embed.js`, in the grammar of `SOVRIUM_FRAME_ANCESTORS`. Only those forms' pages are relaxed; every other address keeps refusing to be framed                                                                                                                                                                                            |
| `SOVRIUM_PREVIEW_TOKEN`         | unset (no gate)                                   | A secret of at least 32 characters. Set, the app answers `404` to every request that does not carry it, except a health probe from the machine itself                                                                                                                                                                                                                                                                         |
| `SOVRIUM_DEV_PUBLIC`            | unset (dev mode on a public address is announced) | `on`, `true`, `1` or `yes` says a dev-mode instance is reachable at a public address on purpose: the startup warning is not printed, and every response asks search engines not to index it (`X-Robots-Tag: noindex`, a `noindex` robots meta, `/robots.txt` disallowing everything). Ignored unless `SOVRIUM_DEV_MODE` is on                                                                                                 |
| `PAGES_PREVIEW_DRAFT_LANGUAGES` | unset (draft languages are served to nobody)      | `true` serves every draft language of every page on this instance, for review before it is published: each answer carries `X-Robots-Tag: noindex, nofollow`, `Cache-Control: private, no-store` and a `noindex, nofollow` robots meta, is never kept in the page cache, and stays out of the sitemap, the `hreflang` links and `llms.txt`. Set it on your own running copy or a staging instance, never on the published site |

### A private preview

With `SOVRIUM_PREVIEW_TOKEN` set:

1. Without the token, every address answers the platform's plain `404`, with no cookie. A wrong token looks the same.
2. Opening `https://<host>/<path>?preview=<token>` redirects to the address without `preview` and sets the cookie `__Host-sovrium-preview` (`Secure; HttpOnly; SameSite=None; Path=/`).
3. The browser is then admitted while the cookie lasts. The app's own sign-in and permissions still apply, and `/_admin` asks for its own sign-in.
4. Restarting with a new token turns old cookies away.

Pages, files, the API, realtime, `/mcp`, inbound webhooks, `robots.txt` and the sitemap all answer `404` without it. Everything carries `noindex`. The token is never logged; the access log writes `?preview=***`. With `SOVRIUM_FRAME_ANCESTORS` too, your page can frame the preview at `?preview=<token>`.

:::details When a preview or frame setting refuses or leaks

- **A token under 32 characters** stops the start: `SOVRIUM_PREVIEW_TOKEN must be at least 32 characters`.
- **The cookie needs HTTPS**, except on `http://localhost`.
- **The health exemption**: `GET /api/health` from `127.0.0.1` or `::1` with no forwarding header answers liveness. Behind a proxy on the same host, make the proxy set `X-Forwarded-For` (or `Forwarded`) on every request, or strangers reach the exemption.
- **A frame or embed origin** with a path, a wildcard host, `*`, a keyword such as `'self'`, an `http://` origin other than localhost, or nothing stops the start, for instance `SOVRIUM_FRAME_ANCESTORS: "https://editor.example.com/app" is not an origin (no path allowed)`.

:::

### Draft languages

A page listing `languages` is published in those alone; other declared languages are drafts that answer `404` (see **Pages Overview**). `PAGES_PREVIEW_DRAFT_LANGUAGES=true` serves them, printing once: `Draft languages are served (PAGES_PREVIEW_DRAFT_LANGUAGES=true): this instance is a preview, never the published site.` A config reload keeps the value the process started with.

## A front-end on another origin

A front-end on another origin (a static site, a framework app, `http://localhost:5173`) calls the records, files and sign-in routes from the browser. The browser reads the answers only when the instance names its origin.

| Variable               | Default                                               | Description                                                                                                                                                                                                                                                        |
| ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SOVRIUM_CORS_ORIGINS` | unset (no other site may call the API from a browser) | Origins whose browser code may call `/api/tables/*`, `/api/buckets/*` and `/api/auth/*` with the visitor's session, separated by commas or spaces. Each is `https://host` or `https://host:port`, or `http://localhost` / `http://127.0.0.1` with an optional port |

Listed origins get credentialed answers and preflights, so `fetch(url, { credentials: 'include' })` signs a person in and reads and writes as them. On a public deployment the session cookie becomes `SameSite=None; Secure`. `/api/admin` never answers another origin. Case, a trailing `/` and default ports are ignored. See **Security Hardening**.

:::details Cross-origin refusals

- **A cookie-bearing write or live subscription from an unlisted origin** is refused with `403` on every public deployment, whether or not this variable is set. Requests with no `Origin`, from servers and scripts, are not affected.
- **A wildcard, `*`, a path, `http://` to a host other than localhost, or an empty entry** stops the start, for instance `SOVRIUM_CORS_ORIGINS: "https://*.example.com" is not allowed (no wildcard host)`.

:::

## Redirecting a retired hostname

| Variable                       | Means                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------- |
| `SOVRIUM_REDIRECT_HOST`        | The retired hostname to match, case-insensitively and with any port stripped |
| `SOVRIUM_REDIRECT_HOST_TARGET` | The path prefix matched requests land under; no trailing slash               |

```bash
SOVRIUM_REDIRECT_HOST=docs.example.com
SOVRIUM_REDIRECT_HOST_TARGET=/en/docs
```

A request on the retired host answers `301` to `BASE_URL` plus the prefix plus the original path and query. The host is read from `X-Forwarded-Host` behind a declared proxy (`TRUSTED_PROXY_HOPS`), else `Host`. Both variables must be set, or nothing happens. Set `BASE_URL` too, or the redirect points back at the retired host.
