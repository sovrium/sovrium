# API Conventions

> Every REST route is generated from the app's config: a table, a form, an automation or a bucket is
> declared once and its endpoints exist. This page is the engine's contract for WRITING such a route.
> What each endpoint accepts and answers is documented for users in the in-binary manual, and this
> page links there instead of repeating it.

## Where the contract lives

| Question                                  | Source of truth                                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| What a request or an answer looks like    | The Effect Schema under `src/domain/models/api/<feature>/`                                                             |
| Which routes exist, for a caller          | `/api/openapi.json` of a running app, or `sovrium docs` (`src/presentation/api/openapi/api-endpoints.docs.md`)         |
| Record routes, envelopes, list parameters | `src/presentation/api/tables/records-overview.docs.md`, `records-filtering-sorting.docs.md`, `records-filters.docs.md` |
| Batch ceilings                            | `src/presentation/api/tables/records-batch.docs.md`                                                                    |
| Every status and error `code`             | `src/presentation/api/openapi/api-status-codes.docs.md`                                                                |
| Rate limits                               | `src/cli/commands/env-vars-rate-limits.docs.md`                                                                        |
| Calls from another origin                 | `src/cli/commands/env-vars-access-origins.docs.md` (`SOVRIUM_CORS_ORIGINS`)                                            |

## Route families

| Family                                                | Generated from | Note                                                                |
| ----------------------------------------------------- | -------------- | ------------------------------------------------------------------- |
| `/api/tables/:tableId/records` and its sub-routes     | `tables`       | `:tableId` is the table's numeric id or its name                    |
| `/api/forms/:name/submissions`                        | `forms`        | A page has no submission route of its own: its form does            |
| `/api/automations/:name/trigger`, `/webhook`, `/runs` | `automations`  | One run is `/api/automations/runs/:id`                              |
| `/api/buckets/:bucketName/files`                      | `buckets`      | An attachment is uploaded to its bucket, then linked in a record    |
| `/api/read-models/:name`                              | `readModels`   | [declarative-read-models.md](./patterns/declarative-read-models.md) |
| `/api/auth/*`                                         | `auth`         | Better Auth's own routes                                            |

## Request and answer shapes

- **A record write carries a `fields` object**: `{ "fields": { "email": "john@example.com" } }`. A
  single create also accepts the bare map; batch and upsert do not.
- **A record answers `id` (a string, exact beyond 2^53) and `fields`**, with the system values beside
  them, never mixed in.
- **A list answers `records` and `pagination`**: `{ page, limit, offset, total, totalPages,
hasNextPage, hasPreviousPage }`. `limit` runs from 1 to 100 and an out-of-range value is a `400`
  naming the range, never clamped (`MAX_PAGE_SIZE`, `src/domain/models/api/common.ts`).
- **A cursor list** (bucket files, most of the operator console's lists) takes `limit` from 1 to 200
  (`src/domain/models/api/cursor-pagination.ts`).
- **`sort` is `field:direction`, comma-separated**: `?sort=priority:desc,name:asc`.
- **Every list parameter has a bound** (`src/domain/models/api/tables/list-parameter-bounds.ts`): a
  new parameter gets one too, or a single request can cost the server as much as it likes.

## Errors

One envelope, built by `sanitizeError` (through `runEffect` or `toErrorResponse`, rule E5), never a
hand-written `c.json({ error })`:

```json
{
  "success": false,
  "message": "Resource not found",
  "code": "NOT_FOUND"
}
```

A refusal that names fields is a `400` with `code: "VALIDATION_ERROR"` and `errors`, an array of
`{ field?, message, code?, rule? }` (`validationErrorResponseSchema`, `src/domain/models/api/error.ts`).

- **An access denial answers `404`, never `403`**, so a hidden record and a missing one look the same
  (rule S1). No session at all is a `401`.
- **A new `code` needs a repair of its own.** `error.ts` lists the codes and why each exists: add one
  only when the caller must do something different from what the nearest existing code says.

## Authentication

A caller is identified by its session cookie or by an API key on the `x-api-key` header; both resolve
through `requireSession`. `Authorization: Bearer` is the OAuth path of the MCP endpoint, not a way to
send an API key.

## Rate limits

Counted per window (`RATE_LIMIT_WINDOW_SECONDS`, 60 by default): API requests per client address
(`API_IP_RATE_LIMIT`), record writes (`RATE_LIMIT_WRITES`) and record reads (`RATE_LIMIT_READS`) per
caller. Past one, the answer is `429` with `code: "RATE_LIMITED"` and a `Retry-After` header. The
defaults are in the manual page above, read from the code by its gates.

## Adding or Renaming a Response Key

A response key lives in two places: the handler that returns it, and the response schema under
`src/domain/models/api/` that the answer is encoded through. Change both in the same commit, because
each half fails on its own:

| What changed                                                  | What the caller gets                                                  |
| ------------------------------------------------------------- | --------------------------------------------------------------------- |
| The handler returns a key the schema does not declare         | The key is silently dropped, or a 500 when the schema is `strictKeys` |
| The schema gains a required key the handler does not send yet | A 500 on every answer                                                 |

Typecheck does not catch the second: `answerWithSchema`
(`src/application/use-cases/admin/admin-read-operation.ts`) takes `unknown`. Read the key back from a
real response.

---

**Related Documentation:**

- [Layer-Based Architecture](./layer-based-architecture.md)
- [Hono RPC and OpenAPI](../infrastructure/api/hono-rpc-openapi.md)
- [Security Best Practices](./security-best-practices.md)
