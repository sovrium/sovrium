# REST API Overview

> The contract every endpoint obeys: the two credentials that authenticate, the one error envelope every failure uses, and the codes that say what to do about it.

Sovrium's REST API covers tables, records, views, activity, analytics and authentication. Every path sits under `/api`, speaks JSON and fails with one error envelope.

```json
{
  "success": false,
  "message": "Authentication required",
  "code": "UNAUTHORIZED"
}
```

The API may still change before v1.0.

## Authenticating

A protected request carries one of two credentials.

| Credential     | How it travels              | When it applies                                      |
| -------------- | --------------------------- | ---------------------------------------------------- |
| Session cookie | `better-auth.session_token` | Always, once auth is configured; the browser default |
| API key        | An `x-api-key` header       | When API keys are enabled for the app                |

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" http://localhost:3000/api/tables/tasks/records
```

Roles and field permissions decide what each request may read and write. An app with no `auth` block runs every request as `guest`. A request without access to a resource gets `404`, never `403`, even when it may read but not change it.

:::details When a request with a valid key answers `401`

`Authorization: Bearer` is not a credential path, even with a valid API key. Send the key in `x-api-key`.

:::

## Field errors

When a failure concerns fields you sent, `errors[]` names each one.

```json
{
  "success": false,
  "message": "One or more fields failed validation",
  "code": "VALIDATION_ERROR",
  "errors": [{ "field": "id", "message": "Cannot write to readonly field 'id'" }]
}
```

Decode `errors[]` as optional and rely on `message`, which is always present.

:::details When `errors[]` is missing

- A refusal about a query parameter carries the message alone: an out-of-range `limit` or `offset`, an unknown `timezone`.
- A database refusal names a column only on a single-record create, and only a field you sent. An update or a batch write gets the same status and code without a field.
- The response never lists the values a field accepts.

:::

## A missing record

Every 404 the API answers has one body, whatever the route: records, automations, forms, buckets, AI, auth, admin, or an `/api/` path no route matches.

```json
{
  "success": false,
  "error": "Not Found",
  "message": "Resource not found",
  "code": "NOT_FOUND"
}
```

A record you may not see, a malformed id and an unknown table all answer it. A field name the table lacks in `filter`, `sort`, `groupBy` or `aggregate` answers it too; in `fields` it selects nothing.

:::details The one 404 with no body

An unknown path under `/api/auth/` is answered by the authentication library with an empty `404`.

:::

## The status map

| Status | `code`                   | Meaning                                                                                            |
| ------ | ------------------------ | -------------------------------------------------------------------------------------------------- |
| `400`  | `VALIDATION_ERROR`       | Validation failure; `errors[]` only when a field is named                                          |
| `400`  | `BAD_REQUEST`            | Malformed request                                                                                  |
| `401`  | `UNAUTHORIZED`           | No session, or an expired one                                                                      |
| `403`  | `FORBIDDEN`              | Authenticated and denied; only on CSV export and the form bulk handlers                            |
| `404`  | `NOT_FOUND`              | Absent, or an access denial wearing the same answer                                                |
| `405`  | `METHOD_NOT_ALLOWED`     | The verb is not one this route accepts; `allowed` lists those that are                             |
| `409`  | `CONFLICT`               | A unique collision with a record the caller may read, single or batch, or a stale optimistic write |
| `413`  | `PAYLOAD_TOO_LARGE`      | The batch payload exceeds the hard 1000-id limit                                                   |
| `415`  | `UNSUPPORTED_MEDIA_TYPE` | The body is not declared `application/json`. Send it with that `Content-Type`                      |
| `429`  | `RATE_LIMITED`           | Rate limit exceeded                                                                                |
| `500`  | `INTERNAL_ERROR`         | Unexpected server error, details redacted; quote its `requestId`                                   |
| `500`  | `DATABASE_ERROR`         | Declared but never sent: a failed query answers `INTERNAL_ERROR`                                   |
| `502`  | `BAD_GATEWAY`            | An upstream answered badly. Retrying may work                                                      |
| `503`  | `SERVICE_UNAVAILABLE`    | The service is temporarily down. Wait and retry                                                    |
| `504`  | `GATEWAY_TIMEOUT`        | An upstream did not answer in time                                                                 |
| `507`  | `QUOTA_EXCEEDED`         | Storing this would exceed the total-storage cap                                                    |

A unique collision answers `409` in a single write and in a batch alike. Other constraint failures answer `400`. Exceeding a batch's per-operation maximum is a `400`.

## Codes with their own repair

These codes name a situation whose fix differs from the nearest general code.

| Code                         | Status | What it means, and what to do about it                                         |
| ---------------------------- | ------ | ------------------------------------------------------------------------------ |
| `STORAGE_ERROR`              | `5xx`  | The object store could not be reached. Retry                                   |
| `TRANSFORM_ERROR`            | `500`  | An image transform failed. The store is fine; the transform parameters are not |
| `AI_PROVIDER_NOT_CONFIGURED` | `503`  | No AI provider is configured. Retrying will never help: set the variable       |
| `TOO_MANY_CONNECTIONS`       | `429`  | Too many open realtime streams. Close one; sending more slowly frees nothing   |
| `TOO_MANY_CODE_ATTEMPTS`     | `429`  | Failed codes locked this address. Even a right code waits for `Retry-After`    |
| `NESTED_REPLY_REJECTED`      | `422`  | The comment replied to is itself a reply. Target the top-level comment instead |
| `EMAIL_ALREADY_REGISTERED`   | `422`  | The invitee already has an account. Sign them in rather than re-inviting       |
| `INVALID_TOKEN`              | `400`  | The invitation token is not one this server issued                             |
| `TOKEN_EXPIRED`              | `410`  | The invitation token has expired. Ask for a fresh invitation                   |
| `IDEMPOTENCY_MISMATCH`       | `422`  | The idempotency key was already used with a different body. Use a fresh key    |
| `ACTION_DISABLED`            | `409`  | The record disables this action. Change the record; retrying will not help     |
| `RECORD_EVENT_DEPTH_LIMIT`   | `409`  | An automation's request to the app's own address would loop past four writes   |
| `MEMBER_AI_LIMIT`            | `429`  | The member spent her allowance with this agent. Wait for `resetsAt`            |
| `AGENT_DAILY_BUDGET`         | `429`  | The agent spent its daily token budget. Wait for `Retry-After`, midnight UTC   |

## What holds everywhere

- List endpoints page their results.
- `DELETE` moves a record to the trash; a query parameter on the same route deletes it for good.
- Auth and admin endpoints are rate-limited.
- There is no API that edits the configuration. Change the config file and redeploy; schema changes apply on the next boot.

The OpenAPI document an instance serves names your app in `info`, with the engine release in `info.x-sovrium-version`. See **OpenAPI**.
