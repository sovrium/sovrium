# REST API Overview

> The contract every endpoint obeys: the two credentials that authenticate, the one error envelope every failure uses, and what a missing record answers.

Use when the person asks: "call my app from a script", "authenticate to the API with a key", "what does an API error look like", "why do I get 404 instead of 403".

## Operation

No operation ships for this yet: send a request with a credential. Every path sits under `/api`, speaks JSON and fails with one error envelope. The API covers tables, records, views, activity, analytics and authentication (**Endpoint Reference**), and may still change before v1.0.

```bash
curl -H "x-api-key: $SOVRIUM_API_KEY" http://localhost:3000/api/tables/tasks/records
```

## Constraints on credentials

- Session cookie `better-auth.session_token`: always, once auth is configured; the browser default. API key on an `x-api-key` header: when API keys are enabled for the app.
- `Authorization: Bearer` is not a credential path, even with a valid API key, and answers `401`. Send the key in `x-api-key`.
- Roles and field permissions decide what each request may read and write. An app with no `auth` block runs every request as `guest`.
- A request without access to a resource gets `404`, never `403`, even when it may read but not change it.

## Constraints on errors

- Every failure answers `{ "success": false, "message": "Authentication required", "code": "UNAUTHORIZED" }` in that shape; the codes are in **API Status Codes**.
- When a failure concerns fields you sent, `errors[]` names each one: `{ "field": "id", "message": "Cannot write to readonly field 'id'" }` under `code: "VALIDATION_ERROR"`. Decode `errors[]` as optional and rely on `message`, which is always present.
- A refusal about a query parameter carries the message alone: an out-of-range `limit` or `offset`, an unknown `timezone`.
- A database refusal names a column only on a single-record create, and only a field you sent. An update or a batch write gets the same status and code without a field.
- The response never lists the values a field accepts.

## Constraints on a missing record

- Every 404 has one body, whatever the route (records, automations, forms, buckets, AI, auth, admin, or an `/api/` path no route matches): `{ "success": false, "error": "Not Found", "message": "Resource not found", "code": "NOT_FOUND" }`.
- A record you may not see, a malformed id and an unknown table all answer it. A field name the table lacks in `filter`, `sort`, `groupBy` or `aggregate` answers it too; in `fields` it selects nothing.
- An unknown path under `/api/auth/` is answered by the authentication library with an empty `404`.

## Constraints that hold everywhere

- List endpoints page their results. Auth and admin endpoints are rate-limited.
- `DELETE` moves a record to the trash; a query parameter on the same route deletes it for good.
- There is no API that edits the configuration. Change the config file and redeploy; schema changes apply on the next boot.
- The OpenAPI document an instance serves names your app in `info`, with the engine release in `info.x-sovrium-version` (**OpenAPI**).

## Prove it live

`curl -i -H "Authorization: Bearer $SOVRIUM_API_KEY" http://localhost:3000/api/tables` answers `401`; the same key on `x-api-key` answers `200`.
