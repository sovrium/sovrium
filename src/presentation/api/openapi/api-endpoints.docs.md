# Endpoint Reference

> The paths the REST API serves for health, tables, views, database functions, activity and analytics. Records and authentication have their own pages.

Use when the person asks: "is my server up", "which URL lists my tables", "call my database function over HTTP", "read the analytics from a script".

## Operation

No operation ships for this yet: call the route. Every path sits under your instance's base URL; **REST API Overview** covers the credentials, the error envelope and the codes. Record routes are in **Record Endpoints**, sign-in and key routes in **Authentication Endpoints**.

```bash
curl http://localhost:3000/api/health?probe=db   # readiness: 200, or 503 when the database is down
```

## Health and tables

- `GET /api/health`: server status. No credential required; an app with authentication answers `{ status, version }` unless the caller is an admin, signed in with a passkey when `auth.passkeys.requireForAdmin` is on.
- `GET /api/health?probe=db`: readiness. One database query with a 2-second budget: `200` `{ status: 'ok', checks: { db: 'ok' } }`, or `503` with `status: 'degraded'` and `db` reading `timeout` or `error`. Any other `probe` value answers `400`. While a server waits for a database it could not reach at boot, both health routes answer `503` `degraded` with `db: 'error'` (**Environment Variables: Startup Warnings and Small Hosts**).
- `GET /api/tables`: the tables whose records you may read, `200` with an empty list when there are none. `GET /api/tables/{tableId}`: one table, for the same callers; anyone else gets `404`. `GET /api/tables/{tableId}/permissions`: the table's permissions.
- `GET /api/tables/{tableId}/export`: records as CSV. `GET /api/tables/{tableId}/print`: a view as a document laid out for paper.
- Webhooks, admins only: `GET /api/tables/{tableId}/webhooks`; `POST .../webhooks/{webhookName}/test` sends a test delivery; `GET .../webhooks/{webhookName}/deliveries`, `GET .../deliveries/{deliveryId}`, `POST .../deliveries/{deliveryId}/retry`.

## Views and database functions

- `GET /api/tables/{tableId}/views`, `GET /api/tables/{tableId}/views/{viewId}`: a table's views, one view.
- `GET /api/tables/{tableId}/views/{viewId}/records`: records through a view. This endpoint applies the view's whole configuration, field selection and grouping included. The `view` parameter on the records list does not.
- `POST /api/database-functions/{name}`: call a database function `call` opens to your role. On PostgreSQL, a function declared in `postgres.functions` runs with the reach of the caller's role, for at most 5 seconds, and only reads: see [PostgreSQL objects](/en/docs/postgres-objects).

## Activity and analytics

- `GET /api/activity`, `GET /api/activity/{activityId}`: activity entries, one entry's detail.
- `POST /api/analytics/collect`: collect a page-view event. `POST /api/analytics/click`: collect an outbound click.
- `GET /api/analytics/overview`, `/pages` (top pages), `/referrers` (top referrers), `/devices` (device breakdown), `/campaigns` (campaign stats), `/targets` (click split for one link).
- `GET /api/analytics/events`: raw events; custom events only, without identifiers, under `audience-only`.

## Prove it live

`curl -i "http://localhost:3000/api/health?probe=nope"` answers `400`; `curl -b cookies.txt http://localhost:3000/api/tables` lists only the tables you may read.
