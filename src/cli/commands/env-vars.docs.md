# Environment Variables: App, Server and Database

> Infrastructure configuration is read from the environment, never from the app config: the schema describes your application, the environment describes the machine it runs on.

Set these in a `.env` beside your config, or in your host's environment. Everything is optional: an app boots on SQLite, local files and a generated key. Decide the encryption key before you deploy.

```bash
PORT=3000
BASE_URL=https://myapp.example.com
NODE_ENV=production
TRUSTED_PROXY_HOPS=1
DATABASE_URL=postgresql://user:password@localhost:5432/dbname
SOVRIUM_ENCRYPTION_KEY=<64 hex characters>
```

That is a complete deployed configuration, with one secret. This page covers the server; the rest is grouped elsewhere:

- **Env Vars: Database**: `DATABASE_URL`, the pool and read replicas.
- **Env Vars: Secrets**: the encryption key, the auth secret, the first administrator and OAuth providers.
- **Env Vars: Directories**: the project and data directories.
- **Env Vars: Hosting** and **Env Vars: Public Access**: running under a supervisor, framing, previews and cross-origin calls.
- **Env Vars: Services**, **Env Vars: Observability** and **Env Vars: AI**: storage, email, telemetry and AI.
- **Signing Keys**: the seal, timestamp authority and one-time-code secret of signing flows.

## Application and server

| Variable                         | Default                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_SCHEMA`                     | —                       | The config as inline JSON, inline YAML, or a remote URL, instead of a file path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `APP_SCHEMA_FILE`                | —                       | A path to the config, for a document too large to pass inline                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `PORT`                           | `3000`                  | Port to bind, 1 to 65535, or `0` for any free port. A port set here that another process holds refuses to start                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SOVRIUM_BIND_HOST`              | `localhost`             | Network interface to bind: `localhost` or an IP literal such as `127.0.0.1`, `0.0.0.0` or `::`; anything else, a machine name included, refuses to start. `HOSTNAME`, its deprecated spelling, is still honoured while this is unset, with one warning per boot                                                                                                                                                                                                                                                                                                                            |
| `BASE_URL`                       | `http://localhost:PORT` | Canonical public origin, used for auth callbacks, email links and OAuth issuer URLs, and for every URL a crawler reads: sitemap `<loc>` entries and the `Sitemap:` line of `robots.txt`, `hreflang` alternates on a page with no absolute `canonical`, `llms.txt` links and synthesised article JSON-LD, and the origin of every signed file link. Without it those fall back to the request's host, and a page with no absolute `canonical` publishes no `hreflang` alternates at all; a multi-language app says so in one `⚠` row of the startup banner (not in a `sovrium dev` session) |
| `NODE_ENV`                       | unset                   | Set to `production` on every deployed instance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TRUSTED_PROXY_HOPS`             | `0`                     | How many reverse proxies sit in front of the app, 0 to 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `TRUSTED_CLIENT_IP_HEADER`       | unset                   | The one header your reverse proxy writes the client's address into, such as `CF-Connecting-IP` or `X-Real-IP`. Read only with `TRUSTED_PROXY_HOPS` set, and then in place of `X-Forwarded-For` for the client's address; set without it, or naming `X-Forwarded-For`, `Forwarded` or an `X-Sovrium-` header, it refuses to start                                                                                                                                                                                                                                                           |
| `GEOIP_DATABASE`                 | unset                   | The path of a country database in the MaxMind format (GeoLite2 Country, GeoIP2 Country), read at start and again when the file changes. A form's `access.countries` reads the visitor's country from it, by the address `TRUSTED_PROXY_HOPS` decides. While it is unset or cannot be read, every form with a country rule answers every visitor as an unknown form, and the server prints a warning naming the variable and those forms                                                                                                                                                    |
| `API_IP_RATE_LIMIT`              | `1200`                  | API requests allowed per client address per `RATE_LIMIT_WINDOW_SECONDS` window, ahead of every session lookup; raise it when many users share one address                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `RATE_LIMIT_WINDOW_SECONDS`      | `60`                    | Length in seconds of the window every per-address rate limit counts in (sign-in, mail-sending auth routes, records, activity, the API ceiling); a whole number above zero, anything else refuses to start                                                                                                                                                                                                                                                                                                                                                                                  |
| `RATE_LIMIT_WRITES`              | `120`                   | Record writes (create, update, delete, all four methods together) one caller may make per window under `/api/tables/*`; a batch request is one write. A whole number above zero, anything else refuses to start                                                                                                                                                                                                                                                                                                                                                                            |
| `RATE_LIMIT_READS`               | `600`                   | Record reads one signed-in person may make per window under `/api/tables/*`, a ceiling no page reaches that slows a session copying a whole base. Calls of database functions (`/api/database-functions/*`) draw on a budget of their own of the same size, and spend no write. A whole number above zero, anything else refuses to start                                                                                                                                                                                                                                                  |
| `SOVRIUM_FEED_MAX_ROWS`          | `50000`                 | The most rows one answer of a view's feed holds, 1 to 200000; a larger view answers that many and sends `X-Sovrium-Feed-Truncated: true`, and a view emailed from a page with more rows is refused with `413` before anything is sent. Checked at boot                                                                                                                                                                                                                                                                                                                                     |
| `SOVRIUM_EMAIL_EXPORT_MAX_BYTES` | `10485760`              | The largest file a view emailed from a page attaches, 65536 to 26214400; a larger one is refused with `413` before anything is sent. Checked at boot                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `SOVRIUM_ADMIN`                  | `on`                    | `off` unmounts the operator console everywhere, whatever the config declares                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SOVRIUM_ALLOW_INSECURE`         | unset                   | `1` or `true` (any case) relaxes CSRF enforcement and secure cookies on any bind, loopback or not, and also opens private and loopback outbound targets; with sign-in (`auth`), a plain-`http` `BASE_URL` on a host that is not loopback still refuses to start; any other non-empty value, `0` and `false` included, refuses to start                                                                                                                                                                                                                                                     |
| `SOVRIUM_TIMEZONE`               | `UTC`                   | IANA zone every scheduled and displayed time defaults to, e.g. `Europe/Paris`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `SOVRIUM_DEV_CLOCK`              | unset                   | Development only: an ISO 8601 instant the server answers every "today" and "now" at; refused when `NODE_ENV=production`, when the public origin is not loopback, or when `TRUSTED_PROXY_HOPS` is set                                                                                                                                                                                                                                                                                                                                                                                       |
| `SOVRIUM_DEV_RETRY_DELAY`        | unset                   | Development only: `max` makes every retry of an automation step or a webhook delivery wait the whole bound of its attempt instead of a random share of it; any other value refuses the start, and so does the variable when `NODE_ENV=production`, when the public origin is not loopback, or when `TRUSTED_PROXY_HOPS` is set                                                                                                                                                                                                                                                             |
| `SOVRIUM_NOTIFY_AUTOMATIONS`     | `on`                    | `off` stops the automation-failure email for the whole instance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SOVRIUM_NOTIFY_TO`              | unset                   | Comma-separated extra addresses that receive the operator emails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SOVRIUM_AUTOMATION_AUTOPAUSE`   | unset                   | Pause an automation after this many final failures in a row; unset never pauses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `SOVRIUM_NOTIFY_DIGEST`          | `weekly`                | `off` stops the weekly summary email for the whole instance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `SOVRIUM_NOTIFY_DIGEST_CRON`     | `0 8 * * 1`             | When the weekly summary goes out, as a five-field cron expression in the operator timezone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

Run limits are on **Environment Variables: Automation Limits**.

### The operator timezone

`SOVRIUM_TIMEZONE` is the default zone for cron triggers, agent schedules, `date` actions, template date helpers, record display and retention days. An explicit `timezone` on any of them wins. POSIX `TZ` is ignored. An unknown zone refuses to start; changes take a restart.

### The development clock

`SOVRIUM_DEV_CLOCK` pins "today" and "now" to an instant, such as `2026-09-24T10:00:00+02:00` or `2026-09-24`, read as UTC without an offset. Use it to review an app seeded on one day as it looked that day.

Relative-date filters, `$now` prefills, clock formulas, `{{today}}` and `{{now}}`, seeded `created_at`, and the console's activity timeline follow it. Record timestamps, expiries, scheduled firing times and the browser keep the real clock.

:::details When the development clock refuses or lingers

- **Refused at boot, and by `sovrium seed`**, under `NODE_ENV=production`, with a public origin (`BASE_URL`, else the bind), with `TRUSTED_PROXY_HOPS` set, or with a value that is not ISO 8601. An instance behind a proxy that still sets it refuses to start after an upgrade: unset it and keep `TRUSTED_PROXY_HOPS`.
- **A formula already stored** keeps its value. Unsetting the variable rebuilds formula triggers on the real clock at the next start.

:::

### Operator emails

When an automation fails after its last retry or times out, Sovrium emails the admin-tier accounts with **Automation alerts** on, plus `SOVRIUM_NOTIFY_TO`, the only audience of an app with no `auth:` block. They also hear about runs interrupted by a restart, an hourly summary of held-back failures, and pauses. `SOVRIUM_AUTOMATION_AUTOPAUSE=<n>` pauses an automation after `n` final failures in a row.

The weekly summary (`SOVRIUM_NOTIFY_DIGEST_CRON`, Mondays 08:00 in `SOVRIUM_TIMEZONE`) goes to accounts with **Weekly summary** on, plus `SOVRIUM_NOTIFY_TO`. It never carries record values, emails or names. A missed week is caught up at the next boot. Set `BASE_URL` so links are absolute. See **Operator Notifications**.

:::details Values the operator emails refuse

A wrong value refuses to start, naming the variable: `SOVRIUM_NOTIFY_AUTOMATIONS` takes `on` or `off`, `SOVRIUM_NOTIFY_DIGEST` `weekly` or `off`, `SOVRIUM_NOTIFY_TO` email addresses, `SOVRIUM_AUTOMATION_AUTOPAUSE` a positive whole number, `SOVRIUM_NOTIFY_DIGEST_CRON` a five-field cron.

:::

### Which config wins

1. The path you pass: `sovrium start ./staging.yaml`
2. `APP_SCHEMA_FILE`
3. `APP_SCHEMA`
4. Auto-discovery in the project directory: `app.yaml`, then `app.yml`, then `app.ts`

A URL in `APP_SCHEMA` is fetched under the rules of `sovrium init --from-url`: `https` hops, at most five redirects, no private targets. Its format comes from a YAML or JSON `Content-Type`, then the path's extension, then JSON and YAML in turn.

### Outbound requests

Actions, webhooks, connections, link previews and other outbound requests never reach private, loopback or link-local addresses, checked for every redirect and every resolved name.

| Variable                               | Effect                                                                                                                                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`       | `1` or `true` lifts the private-address rule, a URL `APP_SCHEMA` included, but not for an OAuth client's metadata document or a busy-times calendar; any other non-empty value refuses to start |
| `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` | Comma-separated host names or IPs, each with an optional `:port`, reached on your network despite the rule                                                                                      |
| `SOVRIUM_EGRESS_ALLOW_HOSTS`           | Comma-separated hosts (`api.stripe.com`) or `*.domain` patterns, the only ones outbound requests may reach                                                                                      |
| `SOVRIUM_EGRESS_PROXY`                 | An `http://` or `https://` proxy every outbound request leaves through, never bypassed                                                                                                          |

:::details Outbound rules in detail

- **Covered by the allow-list and proxy**: http, webhook, file-source, calendar-import and connection actions, table webhooks, token requests, link previews, remote media, PDF remote assets, GIF search, the SMS sender, and `MCP_CLIENT_SERVERS`. Endpoints you set yourself (AI provider, mail server, storage) are not.
- **`*.partner.example`** allows every subdomain but not the domain itself. A listed host is reached on any port and still refused if it resolves privately, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists it.
- **The proxy** takes precedence over `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY`. Unreachable, the request fails. Names are resolved first; a name the server cannot resolve is left to the proxy's DNS, so the proxy must refuse private ranges. Hosts listed as private are reached directly. MCP servers whose names do not resolve are reported unavailable.
- **Refused at start, naming the entry**: a link-local or cloud metadata address in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, a wildcard, range or impossible port there; an allow-list entry wider than one host or domain (`*`, `*.com`, a range, scheme, path or port) or only separators; a proxy that is not an `http` or `https` host address (`socks5://`, a path, a query). The proxy's password is never printed.
- **`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`** does not permit a cleartext hop to a public host, and compares IPv6 addresses by value.

:::

### What `NODE_ENV=production` changes

It turns on long caching for content-hashed assets; without it, every page refetches its whole bundle. It also turns off developer conveniences on a loopback server: the full email in the terminal, `SOVRIUM_DEV_CLOCK`, `SOVRIUM_FAULT_INJECTION` and the `/test/error` route.

Security does not depend on it. A non-loopback `BASE_URL` or `SOVRIUM_BIND_HOST` forces secure cookies and cross-site checks on, and refuses the development switches. Set a real `BASE_URL` in production.

:::details `SOVRIUM_ALLOW_INSECURE`, and the banner lines it triggers

It relaxes secure cookies, CSRF checks and the outbound private-address guard on any bind, for TLS terminated where Sovrium cannot see. It is the most dangerous variable here. Only `1` or `true` relax; anything else non-empty refuses to start, so remove it to switch it off.

- **It does not let sign-in run on plain `http`.** With an `auth` block, a `BASE_URL` such as `http://crm.example.com` refuses to start. Use the `https` address, or a loopback host.
- **A `⚠` line names it** whenever it is accepted on a public origin (`BASE_URL`, else the bind).
- **A second `⚠` line** names `BASE_URL` when the server binds a reachable interface (`SOVRIUM_BIND_HOST=0.0.0.0`) with `BASE_URL` unset or loopback. Set `BASE_URL` to the public origin to clear both.

:::

### Taking the operator console away

`SOVRIUM_ADMIN=off` makes every console path answer `404`, even when the config serves the console. It takes `on` or `off` only; `false` or `0` refuse to start.

`SOVRIUM_CONSOLE_ALLOWED_NETWORKS` keeps the console but limits it to listed IPv4 or IPv6 addresses and CIDR ranges (`203.0.113.0/24,2001:db8:42::/48`). Elsewhere the console, its sign-in and `/api/admin/*`, `/api/auth/admin/*` answer `404` before any session is read. The client address follows `TRUSTED_PROXY_HOPS`. An invalid entry (`203.0.113.7/24` included) refuses to start. It applies beside `auth.networkAccess`.

### Running behind a reverse proxy

`TRUSTED_PROXY_HOPS` says how many `X-Forwarded-For` entries, from the right, your own proxies wrote. The client is the entry that many from the right. Bound straight to a port, leave it unset. Firewall the app's port so only the proxy reaches it.

| Deployment                                                                                 | `TRUSTED_PROXY_HOPS`            | `TRUSTED_CLIENT_IP_HEADER`                                       |
| ------------------------------------------------------------------------------------------ | ------------------------------- | ---------------------------------------------------------------- |
| Behind Caddy, Traefik, nginx appending `X-Forwarded-For`, or a PaaS router (Scalingo, Fly) | `1`                             | unset (or `X-Real-IP` on Scalingo, `Fly-Client-IP` on Fly)       |
| Cloudflare straight to the app, or in front of your own proxy                              | `1`, or `2` with your own proxy | unset, or `CF-Connecting-IP` (when your proxy passes it through) |
| nginx setting only `X-Real-IP`                                                             | `1`                             | `X-Real-IP`                                                      |

A proxy writing the client into one header only goes in `TRUSTED_CLIENT_IP_HEADER`, which then replaces the chain. Never set more hops than proxies you run: callers could pick their own rate-limit bucket.

:::details How the client address and host are read

- **Unset on a proxied deployment**, all visitors share the proxy's rate-limit budget; the first forwarded request logs a warning naming `TRUSTED_PROXY_HOPS`.
- **Too few entries, or an entry that is not an address** (a host name, `unknown`, a zone id): the connection's address counts. Ports and brackets are dropped, and `::ffff:198.51.100.7` is the IPv4 address. `X-Real-IP`, `CF-Connecting-IP` and `Forwarded` are read only when named.
- **The named header missing, holding a list or not an address**: served on the connection's address, with one warning. A platform health check may cause it once. With hops set and no header named, `X-Real-IP` or `CF-Connecting-IP` beside a short chain logs a warning naming the value to set.
- **Forwarded host and scheme** are trusted from one hop up; without `BASE_URL` they shape `$app.origin`, sharing images, sitemap and `llms.txt` links. A forwarded scheme other than `http`/`https`, or a forwarded host that is not a host name, is ignored. A `Host` that is not a host name answers `400`; a request with none is served against the listening address.

:::
