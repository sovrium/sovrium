# Environment Variables: Server Address and Config Source

> Put the app on a server: the port and interface it binds, its public address, which config file it runs, and what `NODE_ENV=production` changes.

Use when the person asks: "put my app online at my own address", "the links in emails point to localhost", "run it on port 8080", "start it with another config file".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server. Everything is optional: an app boots on SQLite, local files and a generated key.

## Config

```bash
PORT=3000
SOVRIUM_BIND_HOST=0.0.0.0          # listen beyond this machine
BASE_URL=https://crm.example.com   # the address people type
NODE_ENV=production
```

## Constraints

- `PORT` (default `3000`): 1 to 65535, or `0` for any free port. A port set here that another process holds refuses to start (see **Env Vars: Hosting**).
- `SOVRIUM_BIND_HOST` (default `localhost`): `localhost` or an IP literal such as `127.0.0.1`, `0.0.0.0` or `::`. Anything else, a machine name included, refuses to start. `HOSTNAME` is not read. Under the desktop app, loopback only (`localhost`, `127.0.0.0/8`, `::1`).
- `BASE_URL` (default `http://localhost:PORT`): the canonical public origin of auth callbacks, email links, OAuth issuer URLs, sitemap `<loc>` entries, the `Sitemap:` line of `robots.txt`, `hreflang` alternates, `llms.txt` links, synthesised article JSON-LD and every signed file link.
- Without `BASE_URL`, those fall back to the request's host, and a page with no absolute `canonical` publishes no `hreflang` alternates; a multi-language app says so in one `⚠` row of the startup banner (not in a `sovrium dev` session).
- Without it, an instance that answers any host sends its public pages, hosted forms and feed as `private`, so a shared cache never serves one host's links under another; declare it to let a CDN cache them.
- `NODE_ENV`: unset by default; set `production` on every deployed instance.

## Constraints on which config runs

- `APP_SCHEMA`: the config as inline JSON, inline YAML, or a remote URL. `APP_SCHEMA_FILE`: a path, for a document too large to pass inline.
- Order: the path you pass (`sovrium start ./staging.yaml`), then `APP_SCHEMA_FILE`, then `APP_SCHEMA`, then auto-discovery in the project directory: `app.yaml`, `app.yml`, `app.ts`.
- A URL in `APP_SCHEMA` is fetched under the rules of `sovrium init --from-url`: `https` hops, at most five redirects, no private targets. Its format comes from a YAML or JSON `Content-Type`, then the path's extension, then JSON and YAML in turn.

## Constraints on `NODE_ENV=production`

- It turns on long caching for content-hashed assets; without it, every page refetches its whole bundle.
- It turns off developer conveniences on a loopback server: the full email in the terminal, `SOVRIUM_DEV_CLOCK`, `SOVRIUM_FAULT_INJECTION` and the `/test/error` route.
- Security does not depend on it: a non-loopback `BASE_URL` or `SOVRIUM_BIND_HOST` forces secure cookies and cross-site checks on, and refuses the development switches. Set a real `BASE_URL` in production.

## Prove it live

`sovrium start` prints a `listening on` line with the bound address, and a password-reset email sent from the app links to the `BASE_URL` host.
