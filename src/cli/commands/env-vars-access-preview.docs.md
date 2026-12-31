# Environment Variables: Private Preview

> Keep a whole staging instance behind a secret token: without it every address answers `404`, with it a browser is admitted by cookie.

Use when the person asks: "keep the new version hidden until launch", "show the client the staging site, nobody else", "stop Google indexing my test instance".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read once at start, so a change needs a restart.

## Config

```bash
SOVRIUM_PREVIEW_TOKEN=<at least 32 random characters>
```

`SOVRIUM_PREVIEW_TOKEN` (unset: no gate): a secret of at least 32 characters. Set, the app answers `404` to every request that does not carry it, except a health probe from the machine itself.

## How a browser gets in

1. Without the token, every address answers the platform's plain `404`, with no cookie. A wrong token looks the same.
2. Opening `https://<host>/<path>?preview=<token>` redirects to the address without `preview` and sets the cookie `__Host-sovrium-preview` (`Secure; HttpOnly; SameSite=None; Path=/`).
3. The browser is then admitted while the cookie lasts. The app's own sign-in and permissions still apply, and `/_admin` asks for its own sign-in.
4. Restarting with a new token turns old cookies away.

## Constraints

- A token under 32 characters stops the start: `SOVRIUM_PREVIEW_TOKEN must be at least 32 characters`.
- Pages, files, the API, realtime, `/mcp`, inbound webhooks, `robots.txt` and the sitemap all answer `404` without it. Everything carries `noindex`.
- The token is never logged; the access log writes `?preview=***`.
- The cookie needs HTTPS, except on `http://localhost`.
- The health exemption: `GET /api/health` from `127.0.0.1` or `::1` with no forwarding header answers liveness. Behind a proxy on the same host, make the proxy set `X-Forwarded-For` (or `Forwarded`) on every request, or strangers reach the exemption.
- With `SOVRIUM_FRAME_ANCESTORS` too (**Env Vars: Public Access**), your page can frame the preview at `?preview=<token>`.

## Prove it live

`curl -i https://<host>/` answers `404`. Opening `https://<host>/?preview=<token>` in a browser redirects to `/`, sets `__Host-sovrium-preview`, and shows the home page.
