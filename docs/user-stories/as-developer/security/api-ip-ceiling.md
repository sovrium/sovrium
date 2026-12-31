# Per-Address API Ceiling

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/presentation/api/middleware/api-auth-guards.ts` (`applyApiAuthGuards`), `src/presentation/api/middleware/request-guards.ts`, `src/presentation/api/middleware/auth.ts` (`authMiddleware`), `src/presentation/api/middleware/api-ip-ceiling.ts`, `src/presentation/api/middleware/client-ip.ts`, `src/presentation/api/mcp/routes.ts`; the body limits: `src/presentation/api/middleware/request-body-limit.ts`, `src/infrastructure/server/middleware/request-body-door.ts`, `src/domain/kernel/format/json-left-out-numbers.ts`
> **E2E Specs**: `specs/security/api-ip-ceiling.spec.ts`

---

## Overview

Every authenticated API route extracts the caller's session before it runs, and
that extraction is a lookup: the session cookie, or an API key, resolved against
the database. Some routes carry a tighter limit of their own (the records routes,
the activity log, sign-in); every other route relies on this one.

One sliding window per client address now sits ahead of every session lookup on
the API. It is deliberately generous: it exists to stop one address from flooding
the session store, not to shape normal traffic, so it sits above every per-route
limit and those limits keep refusing first. A signed-in caller's own records
budget still applies beneath it.

A request that carries no credential at all — no cookie, no `Authorization`, no
`x-api-key` — has no session to find, so it triggers no lookup. It is
still counted against its address.

A function endpoint (`/fn/<path>`, DEC-1539 Amendment A3) is a door outside
`/api/*` that looks a session up too, so it draws on the same budget, ahead of its
session lookup and of its own `rateLimit`.

---

## US-SECURITY-API-IP-CEILING: One Address Cannot Drive Unlimited Session Lookups

**As a** developer,
**I want to** have every API request counted against one generous budget per client
address before the platform looks up a session,
**so that** a single address cannot hammer my database with session and API-key
lookups through a route that has no rate limit of its own.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                             | Status |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-IP-CEILING-001          | A route with no rate limit of its own serves requests up to the per-address ceiling, then refuses the next one with `429`, a positive `Retry-After`, and the same `RATE_LIMITED` body every other limit answers with                                                                                                  | ✅     |
| API-SECURITY-IP-CEILING-002          | The ceiling is one budget per address shared by every API endpoint: requests spread over several endpoints, none called often, are refused once their total passes it                                                                                                                                                 | ✅     |
| API-SECURITY-IP-CEILING-003          | Behind a declared reverse proxy, an address that has spent the ceiling does not refuse a different client address                                                                                                                                                                                                     | ✅     |
| API-SECURITY-IP-CEILING-004          | With no trusted proxy, rotating a forged `X-Forwarded-For` on every request does not buy a fresh budget — every request counts against the connecting address                                                                                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-005          | A per-route limit lower than the ceiling still refuses first — a signed-in member's records budget runs out on its own while other endpoints keep serving her — and the ceiling still refuses her address once it is spent, signed in or not                                                                          | ✅     |
| API-SECURITY-IP-CEILING-REGRESSION   | One address has one API budget ahead of every session lookup                                                                                                                                                                                                                                                          | ✅     |
| API-SECURITY-IP-CEILING-006          | Requests to the MCP endpoint that carry no valid token count against the per-address ceiling before their API key is looked up, and are refused past it with `429`, a `Retry-After` and a JSON-RPC error body                                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-007          | The MCP endpoint shares the one per-address budget with the API, wherever `MCP_MOUNT_PATH` mounts it, each refusing in its own shape (JSON-RPC on the MCP endpoint, the shared envelope on the API)                                                                                                                   | ✅     |
| API-SECURITY-IP-CEILING-008          | Every IPv6 address inside one /64 draws on one budget, however it is written, and an address in another /64 keeps its own                                                                                                                                                                                             | ✅     |
| API-SECURITY-IP-CEILING-009          | An IPv4 address written as IPv4-mapped IPv6 (`::ffff:a.b.c.d`) is the same client as its IPv4 form, and the next IPv4 address is a different one                                                                                                                                                                      | ✅     |
| API-SECURITY-IP-CEILING-010          | The per-route limits key IPv6 by /64 too: rotating addresses inside one /64 buys no fresh sign-in attempts                                                                                                                                                                                                            | ✅     |
| API-SECURITY-IP-CEILING-011          | A `RATE_LIMIT_WINDOW_SECONDS` that is not a whole number of seconds above zero refuses to start the server, naming the variable and the value                                                                                                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-012          | A page or console request that carries a credential counts against the same per-address budget; one that carries no credential is neither counted nor refused                                                                                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-REGRESSION-2 | The ceiling reaches the MCP endpoint and credentialed pages, keys IPv6 by /64, and refuses a broken window                                                                                                                                                                                                            | [x]    |
| API-SECURITY-IP-CEILING-013          | A request body larger than the largest upload the deployment allows plus 1 MiB is refused with `413` before any route reads it, while a body under that ceiling and an upload just under the file limit are served                                                                                                    | ✅     |
| API-SECURITY-IP-CEILING-REGRESSION-3 | An oversized body is refused by the listener, a legitimate upload is not                                                                                                                                                                                                                                              | ✅     |
| API-SECURITY-IP-CEILING-014          | With the default limits, a JSON body over 1 MiB is refused with `413` (`PAYLOAD_TOO_LARGE`) on sign-in and on the records API before it is read, and nothing is written, while a 2 MiB file uploaded to a bucket is accepted                                                                                          | ✅     |
| API-SECURITY-IP-CEILING-015          | Requests to a function endpoint under `/fn/` count against the per-address ceiling before their credential is checked, and are refused past it with the same `429` answer, a wrong shared secret included                                                                                                             | ✅     |
| API-SECURITY-IP-CEILING-016          | A JSON answer over the API limit is refused with `413` (`PAYLOAD_TOO_LARGE`) on every road into a public form (submission, draft, edit, step advance), with nothing kept, while an answer carrying a 2 MiB photo is accepted                                                                                          | ✅     |
| API-SECURITY-IP-CEILING-017          | Only a multipart post raises the limit of a public form: a URL-encoded answer, a multipart label with no boundary and a body sent without its length are held to the API limit, and a post labelled multipart is never read as JSON                                                                                   | ✅     |
| API-SECURITY-IP-CEILING-018          | A record import and the bulk form posts of a table are held to the API limit, with nothing written, while a record form post carrying a 2 MiB photo is accepted                                                                                                                                                       | ✅     |
| API-SECURITY-IP-CEILING-019          | A route that takes a file holds a JSON body to the API limit, while a 2 MiB JSON file sent as a file or to a signed upload address is stored                                                                                                                                                                          | ✅     |
| API-SECURITY-IP-CEILING-020          | An address outside `/api` that reads a body holds it to the same limit: the MCP endpoint and the password prompt of a short link refuse one over it with `413`                                                                                                                                                        | ✅     |
| API-SECURITY-IP-CEILING-021          | A sign-in body under the size limit made of a long list of objects keyed by high whole numbers alone is refused with `413` before it is read, however it is written, while bodies of the same size keyed by ordinary numbers reach the route                                                                          | ✅     |
| API-SECURITY-IP-CEILING-022          | Every road that reads JSON refuses such a body with the same `413`, signed in or not and whatever its label, with nothing written: a public form, the records API, a webhook, a function and the MCP endpoint; a file holding the same JSON is stored                                                                 | ✅     |
| API-SECURITY-IP-CEILING-023          | JSON carried inside another body is held to the same bound: a bulk form post whose change is such a list is refused with `413` and changes nothing, and a live connection that sends one is closed with code 1009                                                                                                     | ✅     |
| API-SECURITY-IP-CEILING-024          | An address that reads a token or a passkey answer from the body refuses one over 64 KiB with `413` before it is read, as JSON or as a form post, while the token of a person in 200 groups and an ordinary passkey answer get the answer of the address itself                                                        | ✅     |
| API-SECURITY-IP-CEILING-025          | The page of an invite link and the authorization endpoints refuse a body over the API limit with `413` before it is read, while an ordinary one gets the answer of the address itself                                                                                                                                 | ✅     |
| API-SECURITY-IP-CEILING-026          | The address that records the answer to a connection request refuses a body over 64 KiB with `413` before it is read, as JSON or as a form post, while an ordinary answer gets the answer of the address itself                                                                                                        | ✅     |
| API-SECURITY-IP-CEILING-027          | A comment labelled multipart is read as multipart or refused, however its label is written, while the same comment labelled JSON is posted                                                                                                                                                                            | ✅     |
| API-SECURITY-IP-CEILING-028          | The objects of one body may leave out 2,097,152 whole numbers and no more: a list one object over it is refused with `413`, while the longest list under it and the lists other programs send by the thousand reach the route                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-029          | JSON written as text into a record field is held to the same bound on every road that writes a record: the write is refused and nothing is stored, the records API naming the field with `400`, the texts of one write counted together, on both databases                                                            | ✅     |
| API-SECURITY-IP-CEILING-030          | A record that already holds a JSON text over the bound stays readable: on SQLite that one field reads as the text that was stored, in the record and in a list, and its other fields and the records beside it read whole                                                                                             | ✅     |
| API-SECURITY-IP-CEILING-031          | A form takes as many files as its fields say: the file past what a field takes, and a file under a name the form does not declare, are refused with `400` as they start to arrive, on a submission, an edit, a draft and an autosave, and nothing is stored                                                           | ✅     |
| API-SECURITY-IP-CEILING-032          | A form submission or an edit that is refused leaves none of its files in storage, whether an answer is missing or the database refuses a value another record holds, while the files of a submission that is kept stay                                                                                                | ✅     |
| API-SECURITY-IP-CEILING-033          | A value typed as text into a field AI fills with an extraction, tags or a tone is held to the same bound as any JSON a record keeps: the create or the update is refused with `400` naming the field, on both databases                                                                                               | ✅     |
| API-SECURITY-IP-CEILING-034          | To somebody signed out, uploading to a bucket, deleting from it and asking it for a signed address answer the same whether the app has that bucket or not                                                                                                                                                             | ✅     |
| API-SECURITY-IP-CEILING-035          | A profile picture over its own limit is refused with `413` while it is still arriving, without the server waiting for the rest of it, while one within it is stored                                                                                                                                                   | ✅     |
| API-SECURITY-IP-CEILING-036          | A form counts the stored files an answer names as it counts the files it is sent: more names than a field takes are refused with `400` naming the field before any of them is looked up, on a submission and on an edit, where files already held count too                                                           | ✅     |
| API-SECURITY-IP-CEILING-037          | A signed address that carries no valid signature answers somebody signed out the same whether the app has that bucket or not, to read a file and to store one                                                                                                                                                         | ✅     |
| API-SECURITY-IP-CEILING-038          | A file sent to a form, under the name of its field or an indexed one (`photos[0]`), is held to the size its field takes and to the size its bucket takes: past either, it is refused with `413` naming the field while it is still arriving, on a submission, an edit, a draft and an autosave, and nothing is stored | ✅     |
| API-SECURITY-IP-CEILING-039          | Every address of a bucket answers a person who may not use it as it answers for a bucket the app does not have: reading, listing, storing, deleting and signing, signed in without the right as well as signed out, while a public bucket and a bucket she may use keep their answers                                 | ✅     |

### The ceiling and its setting

- **Scope**: every `/api/*` request except the health check, and every non-API
  path that extracts a session (`/forms/*`, and a form's custom `path`). Better
  Auth's own `/api/auth/*` routes are counted too; their tighter sign-in, sign-up
  and password-reset limits keep refusing first.
- **The MCP endpoint** (`/mcp`, or wherever `MCP_MOUNT_PATH` puts it) is counted
  against the same budget, ahead of its own credential check — an API key costs
  a database lookup, an OAuth token an introspection call. The MCP endpoint's own
  per-caller limits (`MCP_RATE_LIMIT_PER_MINUTE`, `MCP_RATE_LIMIT_PER_DAY`) still
  apply beneath it and, being lower, refuse first.
- **Pages, `.md` twins and the console (`/_admin`)** are counted when the request
  carries a credential — the session cookie, an `Authorization` header or an
  `x-api-key` — because each of those makes the page resolve a session, and an
  `x-api-key` makes it look the key up in the database. A request with no
  credential triggers no lookup and is served from the page cache when it can be,
  so it is neither counted nor refused: an audience browsing a public site from
  one office address never spends the budget. Static assets are never counted.
- **Key**: the client address as every other limit resolves it
  (`getRequestClientIp`), so `TRUSTED_PROXY_HOPS` governs which forwarding header
  is believed, exactly as it does for sign-in. **An IPv6 address is keyed by its
  /64** — the block one connection is handed, inside which a client can pick a
  fresh address for every request — and an IPv4-mapped IPv6 address
  (`::ffff:198.51.100.20`) is keyed as the IPv4 address it carries. This holds for
  every per-address limit, not only the ceiling. What is stored or shown as a
  client's address (activity log, sessions, form submissions) stays the full
  address; only the rate-limit key is truncated.
- **Window**: `RATE_LIMIT_WINDOW_SECONDS` must be a whole number of seconds above
  zero. Any other present value refuses to boot, naming the variable and the
  value — read leniently, `abc` would give every limit a window that is not a
  number and `0` a window of no length, switching every limit off without a
  word.
- **Budget**: `API_IP_RATE_LIMIT` requests per `RATE_LIMIT_WINDOW_SECONDS` window
  (60 seconds by default), default **1200** — twenty requests a second, sustained,
  from one address. That is twice a signed-in person's record-read ceiling
  (`RATE_LIMIT_READS`, 600) and twelve times a visitor's (100), so for one
  person the route limits bind first. Several people behind one address add
  up past it: an office behind NAT or a reverse proxy that forwards one
  address raises `API_IP_RATE_LIMIT` with the number of people sharing it.
- **Why an operator setting**: the ceiling cannot tell two people apart, because
  it runs before the session is known. A team working behind one office address
  shares it, while the records limit counts signed-in callers by user. An operator whose
  users all arrive through one address raises `API_IP_RATE_LIMIT`; nobody else
  needs to touch it. A present but invalid value (zero, negative, not a number)
  refuses to boot, naming the variable, like every other positive-integer
  setting.
- **Refusal**: the shared `rateLimitedResponse` envelope, so a client that
  already handles `429` from one limit handles this one.

### Request body ceiling (API-SECURITY-IP-CEILING-013)

The ceiling above counts requests; this one bounds what a single request may
carry. Several routes read a body before any session exists — sign-in, the
inbound webhook, the analytics collector — so the largest body the server
accepts is a cost anyone can impose. It is set explicitly on the listener, so a
request above it is answered `413` before any route reads a byte:

- **Value**: the largest per-file upload the deployment allows — the highest
  bucket `maxFileSize`, else `STORAGE_MAX_FILE_SIZE`, else the 100 MiB default —
  plus 1 MiB for the multipart envelope, and never below `API_BODY_LIMIT_BYTES`
  (the JSON API's own limit, 1 MiB by default). With the defaults that is
  101 MiB, below the runtime's implicit 128 MiB.
- **Raising an upload limit raises the ceiling with it**, so a bucket that
  allows 500 MB files keeps accepting them.

### Per-route body limits (API-SECURITY-IP-CEILING-014, -016 to -020, -024 to -027)

The listener ceiling is sized for the largest upload. Each request also has a
limit of its own, refused `413` with the `PAYLOAD_TOO_LARGE` error
before the body is read. Which limit applies follows what the body can carry
(DEC-2057):

- **Any body that carries no file**: `API_BODY_LIMIT_BYTES`, 1 MiB by default.
  JSON, a URL-encoded form post, a multipart label that names no boundary, a
  body with no type. It holds on every `/api/*` route, `/api/auth/*` included,
  on the form routes and the record import as on any other, and on the
  addresses outside `/api` that read a body: the MCP endpoint, the password
  prompt of a short link, the invitation page, the authorization endpoints.
- **A multipart post on a route that takes a file** keeps the upload-sized
  limit: bucket uploads, the operator console's bucket upload, form
  submissions, drafts, edits and step advances, the record's own form post,
  its comments, the account avatar, the AI chat attachment and transcription
  uploads.
- **A road where the body is the file itself** keeps its own limit whatever
  the type says: a signed upload, the inbound email door, and the
  error-tracking ingest endpoint (which caps its own stream at 25 MiB unless
  `API_BODY_LIMIT_BYTES` is set).
- **An address that reads a token or a passkey answer** takes at most 64 KiB
  (65,536 bytes) in all, or `API_BODY_LIMIT_BYTES` when that is lower. The size
  has no setting (DEC-2060, point 10). The addresses, all under `/api/auth`:
  `/passkey/verify-registration`, `/passkey/verify-authentication`,
  `/sign-in/social`, `/link-social`, `/oauth2/token`, `/oauth2/introspect`,
  `/oauth2/revoke`, `/oauth2/userinfo`, `/oauth2/end-session`,
  `/oauth2/client/rotate-keys` and `/oauth2/consent`, which takes the answer to a
  connection request and may carry the granted claims as a JSON text. A real
  passkey answer, identity token or consent is a few KB, and 12 KB for the token
  of a person in 200 groups.
- **A body sent without its length** is counted as it arrives.
- **A post labelled multipart is read as multipart or refused**, never as JSON.
  One reading of the label serves the size limit and the route, a comment's
  included.
- **`413` may come before `401` or `404`.** It can show the value of
  `API_BODY_LIMIT_BYTES` and which kinds of route take files, never whether a
  table, a form or a bucket exists.
- **Reading a body takes time in proportion to its size**, however many fields it
  names and however many pieces it arrives in, so it does not keep the server
  from answering others. Held by unit tests, not by a timed spec: a form post of
  as many fields as fit in the limit
  (`src/presentation/api/automations/webhook-body.test.ts`) and a body handed
  over a few bytes at a time (`readAtMost`).

An import of a spreadsheet sends at most 100 rows a call. When those rows are
long enough to pass the limit, the dialog sends them again in halves
(`APP-CSV-IMPORT-011`).

### Files in a form post, and other uploads (API-SECURITY-IP-CEILING-031, -032, -034 to -039)

A form takes as many files as its fields say (DEC-2062):

| Field                                                                        | Files it takes |
| ---------------------------------------------------------------------------- | -------------- |
| A `single-attachment` column, a standalone `attachment`, a signature drawing | 1              |
| A field, or its column, with `maxFiles`                                      | That number    |
| A field that takes several files and names no `maxFiles`                     | 100            |
| A name the form does not declare as a file field                             | None           |

- **When**: the file past that number is refused as its part starts, before its
  content is read. The answer is `400` (`validation_failed`) naming the field:
  « photos takes at most 3 files », « cover takes one file ».
- **Where**: the submission, the edit link, a draft and an autosave.
- **Names count too**: a submission or an edit may name files already stored, as
  JSON or as text. More names than the field takes get the same `400`, before the
  storage is asked about any of them. On an edit, the files the answer already holds
  and sends back count with the others.
- **`photos[0]` is `photos`**: a file under an indexed name is held to the number, the
  size and the bucket of its field.
- **Its size** is held on the same four roads, under either name (`-038`): `413`
  naming the field, as the file passes it. A draft and an autosave keep the answers
  and no file, so a file within its size is received and left out of them.
- **A record written through the API** is no form: a column with no `maxFiles` has no
  number. The storage is asked for lists of names, never once per name. Held
  by a unit test that counts what the storage is asked, not by a timed spec: the time
  already follows the number, and only its length would say anything.
- **An input left empty** is not a file: the part a browser sends for it is not
  counted, whatever its name.
- **A refused submission or edit keeps no file**, whatever refused it: a missing
  answer, a deleted parent, a value another record holds, the anti-spam field. A
  submission that was kept keeps its files even if a later step fails.
- **To somebody signed out**, a bucket's addresses (upload, delete, signed address)
  answer the same whether the app has that bucket or not. Using a signed
  address is the same: its signature is checked before its bucket is looked for.
- **To somebody signed in without the right**, each address of a bucket answers what
  it answers for a bucket the app does not have, the same status and the same body:
  reading, listing, storing (a post that is no form included), deleting, signing one
  address or several (`-039`). So does reading a file, signed out. A public bucket
  says which file it does not have, and so does a bucket she may use.
- **A profile picture** is counted as it arrives against the `maxFileSize` of the
  `avatars` bucket, or 5 MiB.

### What a JSON body may leave out (API-SECURITY-IP-CEILING-021 to -023, -028 to -030, -033)

A JSON body has a second bound beside its length (DEC-2060): the whole numbers
its objects leave out. For each object, it counts the numbers missing below the
highest whole-number key under 1,000, and adds them up over the body. Past
2,097,152 the body is refused `413` (`PAYLOAD_TOO_LARGE`) before it is read,
before anybody is identified, and whether or not the text is complete.

- **What counts**: `{"999":0}` leaves out 999 numbers. An object keyed 0 to 19
  leaves out none, and a key of 1,000 or more counts for nothing. A key is
  counted as it reads once its escapes are undone.
- **What fits whatever its number**: records keyed by id, rows keyed by column,
  figures by year or by day. It takes more than 2,000 objects keyed by a number
  in the hundreds alone, in one request, to reach the bound; a program that does
  splits its list.
- **Where**: every road a caller's JSON takes, whatever its label, the sign-in
  library's routes and the MCP endpoint included; the telemetry intake after
  decompression (`APP-AUTOMATION-TRIGGER-WEBHOOK-TELEMETRY-021`); the JSON
  values of a form post; a message on a live connection, which is closed with
  code 1009.
- **A record field that keeps JSON** (`json`, the AI fields `ai-extract`, `ai-tag`
  and `ai-sentiment`, a signature, an attachment, and on SQLite `array`,
  `multi-select` and a list of people) takes its value as text too. The value is
  counted when the record is written, on every road: the records API, an import, a
  public form, an automation, a script, a tool. The values of one write share one count. The
  write is refused as for any value its field cannot hold: `400` naming the field
  on the records API, `422` on a public form, a failed run for an automation.
- **A record stored before that rule stays readable**: on SQLite the field reads as
  the text that was stored. On PostgreSQL the database hands the value over
  already read, and it reads as it did.
- **Never a file**: a file part, a signed upload and an email are stored, not
  read as JSON.
- **No setting**: nothing Sovrium's own screens, forms and tools send holds such
  a key.

### Implementation References

- **Mount point**: `applyApiAuthGuards` (`src/presentation/api/middleware/api-auth-guards.ts`), immediately after `applyRequestGuards` and before the first `authMiddleware` mount — so it also precedes the records and activity limiters and every session extraction. Reuse `createSlidingWindowLimiter` (`src/infrastructure/process/sliding-window-limiter.ts`), `rateLimitedResponse` (`src/presentation/api/runtime/rate-limit-response.ts`) and `getRequestClientIp` (`src/presentation/api/middleware/client-ip.ts`). The form custom-path mounts sit in the same function and need the same guard ahead of them.
- **Credential-less short-circuit** (unit-test contract, not observable end to end): `authMiddleware` (`src/presentation/api/middleware/auth.ts`) does not call `auth.api.getSession` when the request carries no `cookie`, no `authorization` and no `x-api-key` header, and leaves the session undefined. Better Auth resolves no session from such a request, so the answer is the same either way; a unit test on the middleware with a recording `BetterAuthLike` asserts that no lookup runs.
- **Setting**: `API_IP_RATE_LIMIT`, read through `parsePositiveIntEnv` (`src/domain/models/process-env/positive-int-env.ts`) with a default of 1200; the window reuses `getRateLimitWindowMs` (`src/presentation/api/auth/auth-route-utils.ts`).
- **The default is guarded by the existing suites**: `specs/tables/rate-limiting.spec.ts` sends more than 200 requests from one address in one window, and the auth rate-limit specs in `specs/authentication/security-enforcement.spec.ts` rely on their own lower limits refusing first — both stay green only if the default sits above them.
- **MCP**: mount the same ceiling middleware instance on the MCP mount path (`setupMcpRoutes`' `config.mountPath`, `src/presentation/api/mcp/routes.ts`) ahead of `authenticateMcpRequest`, for both `POST` and `GET`. A mount under `/api/` is already covered by the `/api/*` mount and must not be counted twice.
- **IPv6 /64**: one rate-limit key function next to `getRequestClientIp` (the pure rule in `src/domain/kernel/url/client-ip.ts`: parse, expand `::`, lower-case, keep the first four groups; unwrap `::ffff:a.b.c.d`; leave IPv4 and unparseable values unchanged) used by every limiter that keys on the client address today — ceiling, auth, admin, records, activity, command search, AI, transcription, analytics, links, webhooks, forms, comments. Callers that STORE an address keep `getRequestClientIp`.
- **Window validation**: a boot parser for `RATE_LIMIT_WINDOW_SECONDS` in `src/domain/models/process-env/` beside `parseApiIpRateLimit`, joined to `validateBootEnvironment` (`src/application/use-cases/server/start-server.ts`) so a bad value surfaces as `InvalidEnvVarError` with the message `RATE_LIMIT_WINDOW_SECONDS must be a whole number of seconds above zero; "<value>" is not one.`
- **Pages and the console**: the ceiling is mounted on the page, `.md` twin and `/_admin` routes behind a "carries a credential" predicate (session cookie by name, `authorization`, `x-api-key`) — the same predicate as the credential-less short-circuit in `authMiddleware`, shared rather than restated.
- **Checklist**: `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Coverage Summary

| User Story                 | Title                                              | Spec Count               | Status  |
| -------------------------- | -------------------------------------------------- | ------------------------ | ------- |
| US-SECURITY-API-IP-CEILING | One address cannot drive unlimited session lookups | 35 @spec + 3 @regression | Covered |
