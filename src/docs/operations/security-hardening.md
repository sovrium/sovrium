# Security Hardening

> Hardened response headers, CSRF and cross-origin checks, upload and mail rules, and 404-not-403 anti-enumeration, applied in code on every response.

Every Sovrium app gets hardened headers, CSRF checks, rate limits and `404` answers for what a caller may not see, in the server itself, with or without a proxy. On a public host, set two variables:

```bash
BASE_URL=https://crm.example.com   # the address people type: turns on CSRF checks and Secure cookies
TRUSTED_PROXY_HOPS=1               # one reverse proxy in front of the server
```

Rate limits have their own page, **Rate Limits**, and requests the server sends out are covered in **Outbound Requests**.

## Defaults for a new app

A config that says nothing about access opens nothing. Each default is one line to change:

- **Sign-up is closed.** People join by invitation or are created by an administrator, unless the config says `allowSignUp: true`. See **Registration Control**.
- **Password accounts confirm their address when the app also offers OAuth or SSO**, so nobody can hold an address a provider later signs into. Set `requireEmailVerification: false` on the strategy to turn it off.
- **An app with no `auth` block serves only what a table opens with `all`**, one operation at a time, on every door: API, pages, search, AI chat, feeds, static export, MCP. Anything else answers `404`.
- **A public bucket takes uploads from administrators only**, unless it declares `permissions.upload`.

:::details Reading a table without sign-in

On an app with no `auth` block, `authenticated` and role lists admit nobody. Field `read` rules do not narrow what a visitor sees of a table she may read, but a write-only field is never returned. The operator console mounted into such an app uses the host app's sign-in.

:::

## Accounts and API keys

- A password reset signs out every session and revokes the account's API keys. Turning on two-step verification revokes every other session and the API keys.
- Adding an API key or a passkey emails the owner.
- An address on a domain an `sso[].domains` entry owns cannot sign up with a password or move there by an email change. A first SSO sign-in never joins an account whose address was never verified.
- Only administrators change groups and the organisation; anyone else gets `404`. A non-administrator joins the organisation as a member, never its owner.
- An API key lasts one year unless created with a shorter `expiresIn`. It can read its own session (`GET /api/auth/get-session`) and revoke itself (`POST /api/auth/api-key/delete`), and every other `/api/auth/` route answers it `404`. See **API Keys**.
- `SOVRIUM_API_KEYS=off` ignores every API key on the instance, whatever `auth.apiKeys` says, and the key endpoints answer `404`. Existing keys are kept for when you turn it back `on`.

## HTTP security headers

Every response, error pages included, carries these headers:

| Header                              | Value or behaviour                                                                                                          |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Strict-Transport-Security`         | `max-age=31536000; includeSubDomains`: a one-year HSTS covering subdomains.                                                 |
| `Content-Security-Policy`           | **Enforced**, structural directives only: `frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`. |
| `X-Frame-Options`                   | `DENY`, the legacy twin of `frame-ancestors 'none'`.                                                                        |
| `X-Content-Type-Options`            | `nosniff`, disabling MIME sniffing.                                                                                         |
| `Referrer-Policy`                   | `strict-origin-when-cross-origin`; `no-referrer` on a form page opened from a resume or edit link.                          |
| `Cross-Origin-Opener-Policy`        | `same-origin`.                                                                                                              |
| `Cross-Origin-Resource-Policy`      | `same-origin`.                                                                                                              |
| `Permissions-Policy`                | Denies camera, microphone, geolocation, payment, USB, accelerometer, gyroscope and magnetometer.                            |
| `Origin-Agent-Cluster`              | `?1`, requesting origin-keyed agent clustering.                                                                             |
| `X-DNS-Prefetch-Control`            | `off`.                                                                                                                      |
| `X-Download-Options`                | `noopen`.                                                                                                                   |
| `X-Permitted-Cross-Domain-Policies` | `none`.                                                                                                                     |
| `X-XSS-Protection`                  | `0`, disabling the legacy auditor that CSP supersedes.                                                                      |
| `X-Powered-By`                      | **Removed**: the framework fingerprint is stripped.                                                                         |

The policy has no `script-src` or `style-src`, so it does not restrict inline scripts and styles. HSTS is sent over plain HTTP too, where browsers ignore it.

### Let another site frame the app

By default no site may show the app in a frame. To allow your own dashboard, list its origin:

```bash
SOVRIUM_FRAME_ANCESTORS=https://dashboard.example.com
```

Responses then answer `frame-ancestors <the list>` and drop `X-Frame-Options`. A malformed value stops the start. To keep a staging instance private, see the preview token in **Environment Variables: Hosting Under a Supervisor**.

:::details Pages that relax or tighten framing

- A path an `iframe` of the app's own pages names (`src: /embeds/booking`) answers `frame-ancestors 'self'`, plus your list when set.
- Signed bucket downloads answer a stricter `default-src 'none'`, whatever the list says.

:::

## CSRF and cross-origin requests

A request that carries the session cookie and changes something is refused with `403` when another site sent it. This covers `POST`, `PUT`, `PATCH`, `DELETE`, WebSocket upgrades and event-stream subscriptions. A request from a server or a script, with no `Origin` and no `Sec-Fetch-Site` header, is served.

The check is on unless the server is local. Set `BASE_URL` to the public `https://` address on any host other people can reach: a loopback `BASE_URL` such as `http://localhost:3000` turns the check off even on a published port.

:::details When the check is off

- The check is off, and cookies lose `Secure`, when `SOVRIUM_ALLOW_INSECURE` is `1` or `true`, or when the host is loopback (`localhost`, `127.0.0.0/8`, `::1`). Any other value of `SOVRIUM_ALLOW_INSECURE`, `0` and `false` included, stops the start.
- With sign-in (an `auth` block), `SOVRIUM_ALLOW_INSECURE` does not allow a plain-`http` `BASE_URL` on a host that is not loopback. The server refuses to start, and the message names `BASE_URL`. Use the public `https` address.
- The host is taken from `BASE_URL`, then `SOVRIUM_BIND_HOST`, then `localhost`. A proxy that binds `127.0.0.1` with an `https` `BASE_URL` keeps the check on.
- `0.0.0.0` and `::` are not loopback: `SOVRIUM_BIND_HOST=0.0.0.0` keeps the check on.
- `NODE_ENV` changes none of this.
- Webhooks and `/fn/` endpoints are checked on every method, because a `GET` starts a run. A `GET` carrying the session cookie but neither header is refused.

:::

:::details Startup warnings to act on

- `SOVRIUM_ALLOW_INSECURE` on a non-loopback origin.
- A reachable bind with `BASE_URL` unset or loopback.
- `TRUSTED_PROXY_HOPS` set in front of a loopback socket while `BASE_URL` is unset or loopback: the server is published but behaves as local.
- An `https` `BASE_URL` with `TRUSTED_PROXY_HOPS` unset: every visitor shares the proxy's rate-limit address.
- Dev mode behind a public origin: unset `SOVRIUM_DEV_MODE`, which `sovrium dev` sets, so the sign-in page stops offering an account to every visitor.
- A server that is not strictly local refuses to store a connection token shaped like the test suite's placeholder. Use a real token.

:::

:::details A local server answers only its own names

Bound to loopback with neither `BASE_URL` nor `TRUSTED_PROXY_HOPS` set, the server answers `404` to any host name other than `localhost`, `127.0.0.1`, `[::1]`, its bind address, a loopback `BASE_URL` or a `*.localhost` name. A request forwarded over `https`, or to another name, prints a warning: a reverse proxy stands in front undeclared, so set the two variables.

:::

The records API takes only JSON. A request body not labelled `application/json` is refused with `415 Unsupported Media Type` before anything reads it.

### A front-end on another origin

By default the API sends no CORS header, so no other site can read its answers. List the origins of a front-end you host elsewhere:

```bash
SOVRIUM_CORS_ORIGINS=https://www.example.com,https://app.example.com
```

Each listed origin can call `/api/tables/*`, `/api/buckets/*` and `/api/auth/*` with credentials, and passes the CSRF check. The session cookie becomes `SameSite=None; Secure` so the front-end receives it with `credentials: 'include'`. The operator API (`/api/admin/*`) never answers another origin. The variable's grammar is in **Environment Variables: Hosting Under a Supervisor**.

:::details What a listed origin gets

- `Access-Control-Allow-Origin` with its own origin, never `*`, plus `Access-Control-Allow-Credentials: true` and `Vary: Origin`.
- Preflights for `GET`, `POST`, `PUT`, `PATCH` and `DELETE` with the `Content-Type` and `X-Api-Key` headers, cached ten minutes.
- The session mark (**Sessions**) takes `SameSite=None` too. With no list it is `SameSite=Strict`, and the session cookie `SameSite=Lax`.
- The trusted origins are BASE_URL and this list. Never a wildcard. A SAML provider's entryPoint origin is trusted only for its answer to its own ACS URL.

:::

## Request size

Every API route refuses a body over `API_BODY_LIMIT_BYTES` (1 MB by default) with `413 Payload Too Large`, before reading it. Routes that take a file accept up to the largest upload allowed; see **File Lifecycle & Quotas**.

## 404, not 403

A caller who may not see a record, an admin page or anything else protected gets `404 Not Found`, so they cannot tell it exists. Access is checked before anything else runs. Admin routes check the session before validating parameters, so an anonymous caller learns nothing about their shape.

Record ids count up and can be guessed. A link such as `/rate?ticket=42` lets anyone try `43`, so protect what one person should see with a permission, never with an id in the URL.

## Content from records and requests

A value someone typed is shown as text, never run:

- Rich text is cleaned on every road that writes a record, and again on every read of the records API.
- `email` and `url` formats are checked on every write. A `url` field holds an absolute `http` or `https` address, and a record value placed in `href`, `src` or `action` is dropped when it is not a web address or a path on the app.
- Route and query values, invitation details and other records' values are shown as text inside HTML.
- Page values never go into a script or a style.

## Uploads

A bucket's `permissions` decides who uploads, downloads and deletes. What you leave out:

- **Upload**: any signed-in user on a private bucket; administrators only on a `public: true` bucket.
- **Delete and replace**: the uploader and administrators.
- **Download**: any signed-in user; `public: true` opens it to everyone.

A single upload is capped at 100 MB unless a bucket's `maxFileSize` or `STORAGE_MAX_FILE_SIZE` says otherwise. `allowedMimeTypes` restricts types, and `STORAGE_MAX_TOTAL_SIZE` caps all files together. See **Bucket Permissions**.

:::details Uploads on an app with no sign-in, and form files

- A public bucket takes no upload until it declares one. Nobody owns its files, so a visitor deletes or replaces one only under `delete: all` (or `upload: all` to replace). A refused delete answers `404`.
- The built-in `system` bucket still takes a visitor's form attachment, but a visitor can never delete or replace one.
- A form stores a file only under a field it declares that takes a file. A file under any other name refuses the whole submission.
- `SOVRIUM_FORM_FILE_UPLOADS=off` turns off file questions on every form. An app whose form asks for a file then stops at start, naming the form and question. Any value other than `on` or `off` stops the start.

:::

Who may export a table's records in bulk, and which card numbers or national ids a table refuses or masks, is set per app: see **Data Protection**.

## Mail

Mail to a server on another machine must use TLS: port 465 or `SMTP_SECURE=true`, or a STARTTLS upgrade before anything is sent. `SMTP_ALLOW_PLAINTEXT=1` lifts this for a relay on your own network.

With no mail server, an unsent message is printed whole only on a strictly local server with `NODE_ENV` not `production`. Anywhere else the log gets the recipient and subject, with every link removed.

## Streaming security events

Send security events to your SIEM, apart from ordinary logs, by syslog, OTLP or both:

```bash
SOVRIUM_SECURITY_EVENTS_SYSLOG=tls://siem.example.com:6514
SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT=https://otel.example.com/v1/logs
SOVRIUM_SECURITY_EVENTS_OTLP_HEADERS='authorization=Bearer abc123'
```

The events are every audit-log entry, plus `auth.sign_in.succeeded`, `auth.sign_in.failed`, `auth.sign_out`, `auth.password.reset`, `auth.two_factor.enabled`, `auth.two_factor.disabled`, `auth.api_key.created`, `auth.api_key.revoked` and `auth.network.refused`. Each carries its outcome, time, account id, email and role, client address, user agent, surface and request id. It never carries a password, code, token, cookie, key, session id, request body or record value.

Events reaching your SIEM stay there: erasing an account later does not remove them.

:::details Delivery details

- Syslog accepts `udp://`, `tcp://` or `tls://` with a host and port. Each event is one RFC 5424 message, facility `authpriv`, app name `sovrium`, severity `notice` on success and `warning` on failure. TLS verifies the certificate.
- Sending never holds a request. Up to 1,000 events wait in memory, and each send gives up after five seconds. When the destination does not answer, the oldest events are dropped and each failed send is logged with the count dropped. On shutdown, waiting events get three seconds.
- `auth.two_factor.enabled` is sent when the first code confirms enrolment. For a failed sign-in, the email is the typed address, cut at 320 characters.
- An unreadable value (unknown scheme, missing port, a header with no name) stops the start, without printing a header value or password.

:::

## Secrets and rotation

`SOVRIUM_ENCRYPTION_KEY` (or the `encryption-key` file Sovrium writes in the data directory) protects stored connection credentials. The session-signing secret is derived from it unless you set `AUTH_SECRET`. Plan rotations:

- **A new encryption key** makes stored connection tokens unreadable, so those users reconnect. Without `AUTH_SECRET`, it also signs everyone out.
- **A new `AUTH_SECRET`** signs everyone out and invalidates signed links and tokens. Stored credentials are unaffected.

Setting `AUTH_SECRET` separates the two, at the price of a second secret to keep and back up.

## Backups

The database files and the data directory are readable by the service account only.

A `sovrium backup` archive, though, holds every row and usually the `encryption-key` file: whoever has it can decrypt stored credentials and, without a separate `AUTH_SECRET`, sign in as anyone. Encrypt archives before they leave the machine, restrict who reads them, and test a restore. See **Back Up and Restore**.

**Heap snapshots.** `sovrium heap-snapshot` and `SIGUSR2` write a copy of the server's memory into `heap-snapshots/` in the data directory, mode `0600`. It holds records, sessions and secrets. Nothing opens a debug port or serves a snapshot over HTTP. Keep the data directory private, and delete each snapshot after analysis. See **Heap Snapshots**.

## Updates and reporting

Only the latest release gets security fixes. `sovrium update` installs it and refuses when the checksum is wrong or cannot be read. `--insecure-skip-checksum` skips the check and prints `Checksum not verified`.

Report a vulnerability by email to **security@sovrium.com**, never in a public issue. The project's `SECURITY.md` gives response times.

## Related reading

- **Rate Limits**: every limit, and how callers are counted.
- **Outbound Requests**: what the server may reach on your behalf.
- **Auth Overview**: auth strategies and the `auth` block.
- **Sessions**: session lifetime, revocation and secure cookies.
- **Auth, Roles & RBAC**: the role model and field-level permissions.
- **Table Permissions**: per-table and per-field access control.
- **Bucket Permissions**: who may upload, download and delete files.
- **Back Up and Restore**: what a backup archive holds.
- **GDPR & Privacy**: data export and erasure guarantees.
- **Environment Variables**: `BASE_URL`, `NODE_ENV` and related settings.
