# Environment Variables: Other Origins and Retired Hosts

> Let a front-end on another origin call the API as the signed-in visitor, and send every request on a retired hostname to its new address.

Use when the person asks: "my React site on another domain must read the records", "sign people in from my Vite app on localhost:5173", "redirect the old docs domain to the new site".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read once at start, so a change needs a restart.

## Config

```bash
SOVRIUM_CORS_ORIGINS=https://app.example.com,http://localhost:5173
SOVRIUM_REDIRECT_HOST=docs.example.com
SOVRIUM_REDIRECT_HOST_TARGET=/en/docs
```

## A front-end on another origin

- `SOVRIUM_CORS_ORIGINS` (unset: no other site may call the API from a browser): origins whose browser code may call `/api/tables/*`, `/api/buckets/*` and `/api/auth/*` with the visitor's session, separated by commas or spaces. Each is `https://host` or `https://host:port`, or `http://localhost` / `http://127.0.0.1` with an optional port.

Listed origins get credentialed answers and preflights, so `fetch(url, { credentials: 'include' })` signs a person in and reads and writes as them. On a public deployment the session cookie becomes `SameSite=None; Secure`. See **Security Hardening**.

## A retired hostname

- `SOVRIUM_REDIRECT_HOST`: the retired hostname to match, case-insensitively and with any port stripped.
- `SOVRIUM_REDIRECT_HOST_TARGET`: the path prefix matched requests land under; no trailing slash.

A request on the retired host answers `301` to `BASE_URL` plus the prefix plus the original path and query.

## Constraints

- `/api/admin` never answers another origin.
- Case, a trailing `/` and default ports in an origin are ignored.
- A wildcard, `*`, a path, `http://` to a host other than localhost, or an empty entry stops the start, for instance `SOVRIUM_CORS_ORIGINS: "https://*.example.com" is not allowed (no wildcard host)`.
- A cookie-bearing write or live subscription from an unlisted origin is refused with `403` on every public deployment, whether or not this variable is set. Requests with no `Origin`, from servers and scripts, are not affected.
- Under the desktop app, a page on another `127.0.0.1` port is refused the same way, and `SOVRIUM_CORS_ORIGINS` is ignored.
- The redirect needs both variables, or nothing happens. Set `BASE_URL` too, or the redirect points back at the retired host.
- The host is the `X-Forwarded-Host` entry `TRUSTED_PROXY_HOPS` points at, else `Host`.

## Prove it live

`curl -i -H 'Origin: http://localhost:5173' https://<host>/api/tables` carries `Access-Control-Allow-Origin: http://localhost:5173`. `curl -i -H 'Host: docs.example.com' https://<host>/intro` answers `301` to `BASE_URL` plus `/en/docs/intro`.
