# `sovrium client` — A Typed Client for the Records API, Written Into Your Project

> **Feature Area**: CLI - Building on an app
> **Command**: `sovrium client [config] [--output <file>] [--check]`
> **Source**: `src/cli/commands/client.ts` (the verb), `client/render.ts` (the app's types), `client/runtime.ts` (the embedded runtime)
> **E2E Specs**: `specs/cli/commands/client.spec.ts`
> **Companion Stories**: [validate.md](./validate.md) (`US-CLI-004` — the config is checked the same way before anything is written); [config-validation.md](../config-validation.md) (`sovrium types`, the sibling that writes the config's own declaration)

---

## US-CLI-COMMANDS-CLIENT: `sovrium client` Writes a Typed, Dependency-Free Client for the App's Records API

**As a** developer building my own front-end (a React site, a mobile app, a script) against a Sovrium app,
**I want to** generate one TypeScript file that calls the app's records API with the app's own tables, fields and views as types,
**so that** my editor catches a misspelled table, field or option before I run anything, and I never install a package or hand-write a `fetch` wrapper to talk to my own app.

The client comes out of the binary, the way `sovrium types` writes `sovrium.d.ts`: no package is published to npm (DEC-1048).

### What the verb writes

`sovrium client` reads the config a `sovrium start` would boot (the positional path, or the config
discovered in the current directory), validates it exactly as `sovrium validate` does, and writes
**one file**, `sovrium-client.ts` in the current directory by default, or the file `--output`
names (its directory is created when missing). The file:

- imports nothing and needs nothing installed: the runtime is plain `fetch`, embedded in the
  binary, and type-checks under `strict` with only the standard `ES2022` and `DOM` libraries;
- opens with a do-not-edit banner naming the app and the Sovrium version that wrote it, and
  carries no timestamp, so the same binary over the same config writes the same bytes;
- holds the runtime and the app's types together, because a single file is what a person copies
  into a React, Expo or server project.

It is **overwritten** on every run: it is generated, and a stale client that survived a config
change is exactly what it exists to remove. No other file is created or changed.

`--check` writes nothing. It exits 0 when the file is what the command would write, and 1 when it
is missing or differs, naming the file and the command that refreshes it. That is the form a
pre-commit hook or a CI job runs after a config change.

An invalid config writes nothing: the command prints the same report `sovrium validate` prints
and exits 1.

### The generated client

```ts
import { createClient } from './sovrium-client'

// In a browser: the session cookie, same origin by default
const sovrium = createClient({ url: 'https://crm.example.com' })

await sovrium.auth.signIn({ email, password })
const { data, error } = await sovrium.from('tasks').list({
  filter: { field: 'status', operator: 'equals', value: 'Open' },
  sort: 'due:asc',
  limit: 20,
})
```

| Call                                                                          | Route                                                   | Answers (`data`)                                                |
| ----------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------- |
| `createClient({ url?, apiKey?, headers?, fetch?, timeoutMs? })`               | none                                                    | the client                                                      |
| `auth.signIn({ email, password })` / `auth.signUp({ email, password, name })` | `POST /api/auth/sign-in/email` / `sign-up/email`        | the signed-in user                                              |
| `auth.signOut()` / `auth.getSession()`                                        | `POST /api/auth/sign-out` / `GET /api/auth/get-session` | `null` / the session or `null`                                  |
| `from(table).list(query?)`                                                    | `GET /api/tables/:table/records`                        | `{ records, pagination }`                                       |
| `from(table).get(id)`                                                         | `GET /api/tables/:table/records/:id`                    | one record                                                      |
| `from(table).create(fields)`                                                  | `POST /api/tables/:table/records`                       | the created record                                              |
| `from(table).update(id, fields, { updatedAt? })`                              | `PATCH /api/tables/:table/records/:id`                  | the updated record                                              |
| `from(table).delete(id)` / `restore(id)`                                      | `DELETE …/:id` / `POST …/:id/restore`                   | `{ success: true }` / the restored record                       |
| `from(table).createMany(rows)` / `updateMany(rows)` / `deleteMany(ids)`       | `POST` / `PATCH` / `DELETE …/records/batch`             | `{ created, records }` / `{ updated, records }` / `{ deleted }` |
| `from(table).upsert(rows, { mergeOn })`                                       | `POST …/records/upsert`                                 | `{ records, created, updated }`                                 |
| `from(table).view(viewId).list(query?)`                                       | `GET /api/tables/:table/views/:viewId/records`          | `{ records, pagination }`                                       |

`query` takes the list route's own parameters: `filter` (a condition tree, sent as JSON), `sort`,
`page`, `limit`, `q`, `fields`, `groupBy`, `format`, `timezone`, `lang`. Nothing is added to the
API: every call is a route the app answers, with the request and answer shapes of its
published wire contract.

**Every call resolves, and never rejects, on an HTTP failure.** It answers
`{ data, error: null }` or `{ data: null, error }`, where `error` is the API's own sanitized
answer, `{ status, code, message, errors? }`: `code` is the API's code (`NOT_FOUND`,
`CONFLICT`, `VALIDATION_ERROR`, `UNAUTHORIZED`, …), `errors` lists the fields a `400` names. A
network failure answers `status: 0` and `code: 'NETWORK_ERROR'`, and a request still unanswered
after `timeoutMs` (30 seconds unless set) is abandoned and answers `status: 0`, `code: 'TIMEOUT'`
and the message `No answer within <timeoutMs> ms`. A record the caller may not read
answers exactly as a record that does not exist: `404`, `NOT_FOUND`.

**The conflict token.** `update` sends `updatedAt` when given; a stale one answers
`409 CONFLICT` and changes nothing, so a front-end can tell the person someone else edited the
record.

### Types

For each table the file declares its row, its insert and its update shapes:

| Field                                                                     | TypeScript                                |
| ------------------------------------------------------------------------- | ----------------------------------------- |
| text-like, email, URL, phone, rich text, date and date-time (ISO strings) | `string`                                  |
| number, currency, percentage, rating, duration                            | `number`                                  |
| checkbox                                                                  | `boolean`                                 |
| single select / multiple select                                           | the union of its options / an array of it |
| relationship                                                              | the related record's id, or an array      |
| a type the generator does not model                                       | `unknown`                                 |

- `Row<'tasks'>` is `{ id, fields, createdAt, updatedAt, createdBy?, updatedBy? }`. Every key of
  `fields` is optional and may be `null`: field permissions omit a field a caller may not read,
  so a client typed as if every key were always present would lie.
- `Insert<'tasks'>` requires the fields the config marks `required` and leaves out computed and
  system-written fields (formula, rollup, lookup, count, autonumber, created-at, updated-at,
  created-by, updated-by); `Update<'tasks'>` makes every writable field optional.
- `from()` accepts only a declared table name, `view()` only a declared view id of that table.

### Credentials

- **In a browser** the client sends the session cookie (`credentials: 'include'`). `url` defaults
  to the page's own origin. For a front-end served from **another origin**, the operator sets
  `SOVRIUM_CORS_ORIGINS` on the server to that origin; without it the browser refuses the answer.
  The client does not configure CORS, it only sends the cookie.
- **`apiKey`** sends the `x-api-key` header, for server-side callers only (a script, a server
  route, a scheduled job). A key carries its creator's full role, so a key shipped inside a
  front-end is readable by every visitor. `createClient` **throws** when given `apiKey` where
  `window` exists (a browser, a React Native app), before any request is sent.
- The client never sends `Authorization`; the API does not accept it.

### Out of scope

- Files and buckets (upload, signed URLs), realtime subscriptions, search, aggregates, record
  history, comments, webhooks, import and export. Each is a route the API answers, which a front-end calls directly.
- An npm package. The client is a file in the project, refreshed by re-running the command.
- A query builder (`.eq().order()` chains): `list` takes the list route's parameters as one object.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                           | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-CLIENT-001        | `client` writes one `sovrium-client.ts` in the current directory, or the file `--output` names, which imports nothing, opens with a do-not-edit banner naming the app, and never sends `Authorization`                                                              | ✅     |
| CLI-COMMANDS-CLIENT-002        | The file type-checks under `strict` with only the standard libraries, and code using a declared table, field and option compiles while a misspelled table, field, option or view is refused                                                                         | ✅     |
| CLI-COMMANDS-CLIENT-003        | In a browser, a person who signs in through the client lists the records their row rule lets them read, through the table and through one of its views, with the session cookie                                                                                     | ✅     |
| CLI-COMMANDS-CLIENT-004        | A record the signed-in person may not read answers through the client exactly as a record that does not exist: no data, status 404, code `NOT_FOUND`                                                                                                                | ✅     |
| CLI-COMMANDS-CLIENT-005        | Through the client a person creates, updates with a fresh conflict token, deletes and batch-creates records, and an update with a stale token answers 409 `CONFLICT` and changes nothing                                                                            | ✅     |
| CLI-COMMANDS-CLIENT-006        | A refused call resolves with the API sanitized error unchanged and never rejects, for a create missing a required field (400) and an anonymous read (401)                                                                                                           | ✅     |
| CLI-COMMANDS-CLIENT-007        | In a browser, `createClient` with an API key throws before any request leaves the page                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-CLIENT-008        | Outside a browser, a client given an API key lists records with the key's role                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-CLIENT-009        | Running `client` twice over the same config writes the same bytes and creates no other file                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-CLIENT-010        | `client --check` exits 0 when the file is current, and 1 naming the file when the config changed since, writing nothing either way                                                                                                                                  | ✅     |
| CLI-COMMANDS-CLIENT-011        | An invalid config writes nothing and exits 1 with the validation report                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-CLIENT-012        | By default the file names only the tables, fields and views a person holding the app's default role may read: a table, a field or a view only an admin may read appears nowhere in it, and a consumer naming such a table does not compile                          | ✅     |
| CLI-COMMANDS-CLIENT-013        | `--audience <role>` writes what that role may read and `--audience all` what a visitor who is not signed in may read; `--check` compares against the audience it is given, and a role the app does not declare exits 1 naming the declared roles and writes nothing | ✅     |
| CLI-COMMANDS-CLIENT-014        | On an app with no `auth`, the file names only the tables, fields and views a visitor may read                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-CLIENT-015        | A request the server never answers is given up after `timeoutMs` and resolves, without rejecting, to no data and status 0, code `TIMEOUT` and the message `No answer within <timeoutMs> ms`                                                                         | ✅     |
| CLI-COMMANDS-CLIENT-016        | `--check` given a value, `--check=true` or `--check=false`, still only reports, and leaves a stale file as it is                                                                                                                                                    | ✅     |
| CLI-COMMANDS-CLIENT-REGRESSION | A developer generates the client, builds a front-end on it, and refreshes it after the config changes                                                                                                                                                               | ✅     |

### Implementation References

- **Model verb**: `src/cli/commands/types.ts` (writes a generated file, embedded in the binary at build time by `scripts/build/generate-embedded-config-types.ts`)
- **Wire contract the types must agree with**: `src/domain/models/api/tables/records.ts`, `src/domain/models/api/tables/tables.ts`, `src/domain/models/api/tables/params.ts`, `src/domain/models/api/error.ts`
- **Credentials**: `src/presentation/api/middleware/auth.ts` (session cookie or `x-api-key`)
- **E2E Spec**: `specs/cli/commands/client.spec.ts`
