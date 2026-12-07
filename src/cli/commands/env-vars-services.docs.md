# Environment Variables: Storage, Email and Observability

> Every service here is off, local or frugal by default. You opt _out_ of the default posture by setting a variable; you never have to opt in to get a working app.

Every service works with nothing set: files on local disk, email logged, extras off. Set a variable to change one.

```bash
STORAGE_PROVIDER=s3
STORAGE_S3_ENDPOINT=https://s3.eu-west-3.amazonaws.com
SMTP_HOST=smtp.example.com
```

## Storage

The same config runs on local disk in development and object storage in production.

| Variable                       | Default                         | Description                                                                                                                           |
| ------------------------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `STORAGE_PROVIDER`             | auto                            | `s3`, `local` or `bytea` (PostgreSQL only). Unset selects PostgreSQL bytes on PostgreSQL, local files otherwise                       |
| `STORAGE_LOCAL_DIRECTORY`      | `<data dir>/storage`            | Upload directory; required for `local`                                                                                                |
| `STORAGE_S3_ENDPOINT`          | —                               | S3-compatible endpoint URL; required for `s3`                                                                                         |
| `STORAGE_S3_BUCKET`            | —                               | Bucket name; required for `s3`                                                                                                        |
| `STORAGE_S3_REGION`            | `us-east-1`                     | Region                                                                                                                                |
| `STORAGE_S3_ACCESS_KEY_ID`     | —                               | Access key; required for `s3`                                                                                                         |
| `STORAGE_S3_SECRET_ACCESS_KEY` | —                               | Secret key; required for `s3`                                                                                                         |
| `STORAGE_S3_FORCE_PATH_STYLE`  | `false`                         | `true` for MinIO and other path-style endpoints                                                                                       |
| `STORAGE_DEFAULT_ACCESS`       | `private`                       | `public` serves every stored file without authentication                                                                              |
| `STORAGE_PUBLIC_PATHS`         | —                               | Comma-separated key prefixes served without authentication; literal prefixes only, wildcards refused at startup                       |
| `STORAGE_MAX_FILE_SIZE`        | —                               | Per-file upload cap, in bytes                                                                                                         |
| `STORAGE_MAX_TOTAL_SIZE`       | —                               | Total stored-bytes cap, in bytes                                                                                                      |
| `BUCKET_UPLOAD_TIMEOUT_MS`     | `600000`                        | Longest an upload may take to arrive in full, in milliseconds; an upload still arriving after it answers `504`                        |
| `UPLOAD_SPOOL_MAX_BYTES`       | `536870912`                     | Most bytes uploads still arriving may hold on disk at once; a new upload past it answers `503` with `Retry-After`                     |
| `UPLOAD_SPOOL_DIR`             | a private directory in `TMPDIR` | Directory uploads wait in while they arrive; created private if missing, and the server refuses to start if another user can reach it |
| `STORAGE_TEMP_CLEANUP_AFTER`   | `86400000`                      | Age in milliseconds at which automation temp files become sweepable; `0` disables sweeping                                            |

AI and speech variables are in **Env Vars: AI**; the routing lever `ECO_AI_PROVIDER_PRECEDENCE` is under Ecoconception below.

## Email

Email goes over SMTP; `EMAIL_PROVIDER` switches to the HTTP API of Brevo, Resend or Amazon SES. With no SMTP host, sends are logged, never delivered.

| Variable                      | Default                    | Description                                                                                                                                         |
| ----------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMTP_HOST`                   | unset (disabled)           | SMTP server hostname                                                                                                                                |
| `SMTP_PORT`                   | `587`                      | SMTP server port                                                                                                                                    |
| `SMTP_SECURE`                 | `false`                    | TLS from the first byte; port 465 enables it regardless. Without it the connection must upgrade with STARTTLS unless the SMTP host is local         |
| `SMTP_ALLOW_PLAINTEXT`        | unset                      | `1` or `true` lets a remote SMTP server that offers no STARTTLS receive the account and the message in clear text; any other value refuses to start |
| `SMTP_USER`                   | —                          | Authentication username                                                                                                                             |
| `SMTP_PASS`                   | —                          | Authentication password                                                                                                                             |
| `SMTP_FROM`                   | `noreply@sovrium.com`      | Sender address                                                                                                                                      |
| `SMTP_FROM_NAME`              | `displayName`, else `name` | Sender display name                                                                                                                                 |
| `EMAIL_PROVIDER`              | `smtp`                     | `smtp`, `brevo`, `resend` or `ses`; any other value refuses to start                                                                                |
| `BREVO_API_KEY`               | —                          | Brevo API key; required for `brevo`                                                                                                                 |
| `RESEND_API_KEY`              | —                          | Resend API key; required for `resend`                                                                                                               |
| `EMAIL_SES_REGION`            | —                          | AWS region of the SES account; required for `ses`                                                                                                   |
| `EMAIL_SES_ACCESS_KEY_ID`     | —                          | Access key id that signs SES requests; required for `ses`                                                                                           |
| `EMAIL_SES_SECRET_ACCESS_KEY` | —                          | Secret access key that signs SES requests; required for `ses`                                                                                       |
| `EMAIL_API_URL`               | the provider's own address | Base address of the HTTP transport, for a regional endpoint or a relay; ignored for `smtp`                                                          |

`SMTP_FROM` and `SMTP_FROM_NAME` apply to every transport. A provider key alone never switches transport: only `EMAIL_PROVIDER` does. The app's emails go out under its `displayName`, else `name`, with no vendor branding; set `SMTP_FROM_NAME` for a different sender name. Operator email recipients are under **Operator emails** in the application and server reference.

:::details When email is not delivered, or refuses to start

- **No `SMTP_HOST`.** Sends are logged. The whole message reaches the terminal only on a strictly local server (loopback origin and bind, no `TRUSTED_PROXY_HOPS`, `NODE_ENV` not `production`); elsewhere one line names the recipient, subject and the variable to set. `SOVRIUM_ALLOW_INSECURE` does not change this.
- **The banner warns** when the app relies on email (magic link, email codes, required verification, an `email` action, an agent with `email.send`), and on a public origin.
- **A selected transport with missing credentials** refuses to start, naming the variable. A provider refusal fails the email step with its name and HTTP status.
- **No STARTTLS** on a remote SMTP server fails the send rather than sending the password in clear. `SMTP_ALLOW_PLAINTEXT=1` allows it, for a relay on a network you control. A server on `localhost` needs no upgrade.
- **Sender names** lose quotes, backslashes, angle brackets and control characters. An automation's `email` step and operator emails use the app's `name`.

:::

## MCP server

Off by default. Enabling it requires an `auth` block: the endpoint authenticates on the request's own header. The first eight rows apply to the HTTP route; `MCP_CONFIG_WRITE` applies to the local `sovrium mcp` only.

With MCP on, `BASE_URL` must be the public `https` address people reach. An `http` address is refused unless its host is loopback. If `BASE_URL` is unset and the server listens beyond loopback, it starts and warns. A client that binds its token to a key (DPoP) signs each request for the server's address, so it needs `BASE_URL` on any server that is not local.

| Variable                    | Default           | Description                                                                                                                                      |
| --------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `MCP_ENABLED`               | `false`           | Master switch; the route is mounted only when true                                                                                               |
| `MCP_TRANSPORT`             | `streamable-http` | `streamable-http` mounts the route; `stdio` un-mounts it and reads no stdin                                                                      |
| `MCP_MOUNT_PATH`            | `/mcp`            | Route prefix under `streamable-http`. OAuth sign-in names this address as the resource, so after it changes each connected client signs in again |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60`              | Requests per credential per minute                                                                                                               |
| `MCP_RATE_LIMIT_PER_DAY`    | `5000`            | Requests per credential per day                                                                                                                  |
| `MCP_AUDIT_ENABLED`         | `true`            | Log every tool call to the audit trail                                                                                                           |
| `MCP_EXPOSE_INTERNALS`      | `true`            | Expose internal tables read-only to admin-equivalent roles (`admin` and the app's highest role)                                                  |
| `MCP_CONFIRM_DESTRUCTIVE`   | `true`            | Accepted and no longer read: update, delete and automation tools are always marked destructive                                                   |
| `MCP_CONFIG_WRITE`          | `false`           | `sovrium mcp` only: offer the config write tools, when the project is named explicitly. Inert on the HTTP route, which warns at boot             |

The retired strategy and static-token variables refuse the boot. Your own agents calling other servers use `MCP_CLIENT_SERVERS`, `MCP_CLIENT_TIMEOUT` and the per-server `MCP_AUTH_TYPE_{NAME}`, `MCP_AUTH_TOKEN_{NAME}`, `MCP_AUTH_HEADER_{NAME}`: see **Client Mode**.

## SMS gateway, search and video

Each is the operator's own service, reached only once set. A gateway or search service on this machine needs its host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.

| Variable                    | Default | Description                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SMS_GATEWAY_URL`           | unset   | The gateway's endpoint, `http` or `https`. Unset, a text message step fails naming it. An `http` gateway carrying a token or a user, or a user and password written in the URL, refuses to start unless it is on this host                                                                                                                                                                                                   |
| `SMS_GATEWAY_FORMAT`        | `json`  | `json`: a POST of `{ to, from, body }`, with `Authorization: Bearer <token>` when a token is set. `twilio`: a form POST of `To`, `From`, `Body` with HTTP Basic `<user>:<token>`, which Twilio and compatible APIs accept                                                                                                                                                                                                    |
| `SMS_GATEWAY_TOKEN`         | unset   | The gateway's token; never logged and never kept in a run                                                                                                                                                                                                                                                                                                                                                                    |
| `SMS_GATEWAY_USER`          | unset   | The account the `twilio` format authenticates as                                                                                                                                                                                                                                                                                                                                                                             |
| `SMS_FROM`                  | unset   | The sender the messages come from. `twilio` needs it, with the user and the token                                                                                                                                                                                                                                                                                                                                            |
| `SMS_ALLOWED_COUNTRY_CODES` | unset   | The calling codes a text message step may text, one to four digits each and never beginning with 0, comma separated (`33,32`), or `*` for every destination. A code allows every number that begins with it, so `1` allows the whole North American numbering plan and a short entry allows a whole zone. Unset, a text message step sends nothing and fails naming it; a malformed value refuses to start, naming the entry |
| `SOVRIUM_AUTH_SMS_PER_HOUR` | `200`   | The most sign-in texts the instance sends in one clock hour (the phone sign-in): a whole number from 1 to 100000, or `unlimited` to remove the cap. When it is reached, sign-in by phone pauses for everyone until the hour turns, second-step codes still go out, the other ways in are unaffected, and the console's security events and the server's log show it. Any other value refuses to start, naming the variable   |
| `SOVRIUM_SEARCH_URL`        | unset   | Base URL of a SearXNG-compatible service, queried as `<url>/search?q=…&format=json`. Unset, a search step fails naming it; a value that is not an `http` or `https` URL without a query refuses to start. A service on the same machine is reached only once its host is listed in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`                                                                                                    |
| `VIDEO_ROOM_URL`            | unset   | The video service's address (a Jitsi Meet server, for instance); a room is this address, a slash and the room's name. Unset, no call link is drawn. An address that is not `https`, an `http` address off this host, or a user, password, query or fragment in it refuses to start                                                                                                                                           |

## Ecoconception

Frugality is opt-in, set by the operator, never in the app config.

| Variable                     | Default       | Description                                                   |
| ---------------------------- | ------------- | ------------------------------------------------------------- |
| `ECO_MODE`                   | `balanced`    | `strict`, `balanced` or `lenient`                             |
| `ECO_PAGE_CACHE`             | `on`          | In-memory cache for request-invariant page HTML               |
| `ECO_PAGE_CACHE_MAX_MB`      | `64`          | Byte budget for that cache; oversized entries are refused     |
| `ECO_INDEX_HEADER`           | `on`          | Emit the response eco grade, A to G                           |
| `ECO_LOW_DATA_DEFAULT`       | `off`         | `on`, `off`, or `respect-client` to honour reduced-data hints |
| `ECO_AI_PROVIDER_PRECEDENCE` | `local-first` | `local-first`, `cloud-first` or `local-only`                  |
| `ECO_DESIGN_LAYER`           | `on`          | Emit the design-token override layer                          |
| `ECO_FORM_ANALYTICS`         | `on`          | `off` stops recording form analytics events                   |

An unrecognised value refuses the boot and lists the accepted ones, except for `ECO_AI_PROVIDER_PRECEDENCE`, which falls back to its default. `local-only` with an unreachable local model refuses the boot of an app that uses AI.

## Observability

Error reporting, log, trace and metric export, the Prometheus endpoint and `Server-Timing` are in **Env Vars: Observability**.

## Static builds

Read by `sovrium build`.

| Variable                      | Default                          | Description                                                                                             |
| ----------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_OUTPUT_DIR`          | `./dist`                         | Output directory                                                                                        |
| `SOVRIUM_BASE_URL`            | —                                | Origin of every sitemap entry, canonical and hreflang link; wins over `BASE_URL`                        |
| `SOVRIUM_BASE_PATH`           | —                                | Path prefix for subdirectory deployments; added after `SOVRIUM_BASE_URL` unless it already ends with it |
| `SOVRIUM_DEPLOYMENT`          | —                                | `github-pages` or `generic`                                                                             |
| `SOVRIUM_LANGUAGES`           | every `languages.supported` code | Comma-separated language codes the sitemap lists                                                        |
| `SOVRIUM_DEFAULT_LANGUAGE`    | —                                | Default language code                                                                                   |
| `SOVRIUM_GENERATE_SITEMAP`    | `false`                          | Generate a sitemap, and write the page of each record it lists                                          |
| `SOVRIUM_GENERATE_ROBOTS`     | `false`                          | Generate a robots file                                                                                  |
| `SOVRIUM_BUNDLE_OPTIMIZATION` | —                                | `split` or `none`                                                                                       |
| `SOVRIUM_PUBLIC_DIR`          | —                                | Static-asset directory to copy; `none` disables static serving                                          |

## Development mode

A panel on every page says the instance is in development mode, its data is disposable, and which account to use. Off unless turned on. `sovrium dev` sets these (see **The Dev Session**); a value already set wins.

| Variable               | Description                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------- |
| `SOVRIUM_DEV_MODE`     | Master switch; `on`, `true`, `1` or `yes` turns it on, anything else leaves it off |
| `SOVRIUM_DEV_NAME`     | Name shown in the panel title                                                      |
| `SOVRIUM_DEV_URL`      | Target of the panel's "Learn more" link                                            |
| `SOVRIUM_DEV_EMAIL`    | Display-only sign-in email, never sourced from the admin seed                      |
| `SOVRIUM_DEV_PASSWORD` | Display-only sign-in password, never sourced from the admin seed                   |

Behind a public origin, the banner warns that every visitor sees the email. The old `SOVRIUM_DEMO_*` names are no longer read. Dev mode lets wallet sign-in work locally without `BASE_URL`.

## Map tiles and address suggestions

With nothing set, a `map` draws a neutral grid and requests no tiles, and address questions with `address.autocomplete` ask no geocoder.

| Variable                | Description                                                                       |
| ----------------------- | --------------------------------------------------------------------------------- |
| `MAP_TILES_URL`         | Tile address template over `https://`, containing `{z}`, `{x}` and `{y}`          |
| `MAP_TILES_ATTRIBUTION` | Attribution line drawn in the corner of every map, as the provider's licence asks |
| `GEOCODER_URL`          | A Nominatim-compatible search endpoint the server asks for address suggestions    |

The server asks the geocoder with the typed text, the form's language and countries, nothing identifying the respondent. Lookups are limited to 30 a minute per form and client address, per server process, and wait 3 seconds at most.

The public OpenStreetMap Nominatim service does not allow suggestions as a person types: use your own or one whose terms allow it.

:::details When map or geocoder settings refuse to start

- **`MAP_TILES_URL`** that is not `https://` or lacks `{z}`, `{x}` or `{y}` refuses `sovrium start` and `sovrium build`. An empty value means unset.
- **`GEOCODER_URL`** that is not `https://` (or `http://` on `localhost`, `127.0.0.1` or `[::1]`), or carries a query, fragment, user name or password, refuses both, never printing a password. A private address needs its host and port in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- **A failing geocoder** is answered with fixed words, never its own.

:::

## Seeding

Read by `sovrium seed` only. `SOVRIUM_SEED_PASSWORD` lets a template ship its accounts without their passwords.

| Variable                | Description                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| `SOVRIUM_SEED_PASSWORD` | Password for every `seed/users.yaml` account that does not give its own                 |
| `SOVRIUM_SEED_TODAY`    | The day `{{today…}}` resolves against, as `YYYY-MM-DD`; the `--today` flag wins over it |
