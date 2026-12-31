# US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS: The Connexions directory as a config system-source table

> **Feature Area**: Native Admin Dashboard — Data-tab Connexions directory
> **Schemas** (presentation-layer, over the admin connections endpoints):
>
> - Infrastructure reference (read source) — `src/domain/models/api/admin/connections/connections.ts` (`connectionsListResponseSchema` — secret-free `{ id, name, provider, type, tokenCount, expiresAt, status, createdAt }`)
> - Data-table binding capability — `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (`dataSource.system`) + `…/data-table/columns.ts` (`valueLabels`, `visibleWhen`)
> - Row-action vocabulary — `src/domain/models/app/pages/components/action.ts` (`FetchActionSchema` `mode: 'oauth'` + `confirm`)
>
> **API Routes**: consumes `GET /api/admin/connections` (the table's system source), `POST /api/admin/connections/:id/authorize` ("Connecter"/"Reconnecter"), and `POST /api/admin/connections/:id/disconnect` ("Déconnecter")
> **E2E Specs**: `specs/admin/console/dashboard/connections.spec.ts`
> **Status**: `[x]` Complete
> **Powers**: the Connexions **Données** page (`/_admin/connections`) — the operator's external-connections roster + per-row connect/reconnect/disconnect, on the generic `table`.

---

## Overview

The **Connexions** directory is the operator's external-connections roster — one
row per `system.connections` row with its provider, auth type, token/expiry status
badge, token count, soonest expiry, and created date — reached from the Data-tab
sidebar at `/_admin/connections`. It is a generic, config-driven `table`, declared in `src/admin/config/pages/data/connections.ts`.

The directory exercises several `table` capabilities at once, which shows the generic component can carry a real, behaviour-dense operator surface:

| Capability                 | What the directory uses it for                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `dataSource.system`        | bind the grid to the `GET /api/admin/connections` read endpoint (read-only — a system source, not a DB table, so no record-write UI)  |
| `valueLabels`              | localize the raw enum cells render-only (status / type / token-count) — the `.strict()` endpoint still returns the raw enum           |
| `visibleWhen` (on actions) | gate the per-row connect / reconnect / disconnect affordances by the row's type + token/expiry state (only `oauth2` rows have a flow) |
| `mode: 'oauth'` (fetch)    | the "Connecter"/"Reconnecter" gesture: fetch the authorize endpoint, then navigate the browser to the returned provider URL           |
| `confirm` (fetch)          | the destructive "Déconnecter": a confirmation dialog before any token is revoked                                                      |

> **Dogfooding**: the same vocabulary (`dataSource.system`, `valueLabels`, action `visibleWhen`, `mode:'oauth'`, `confirm`) is available to ANY Sovrium app config, not just the admin
> dashboard.

### The directory's behaviour

**Localized cell values** (the `valueLabels` maps):

| Field        | Raw value → label                                                                        |
| ------------ | ---------------------------------------------------------------------------------------- |
| `status`     | `active` → "Actif" · `expiring-soon` → "Expire bientôt" · `expired` → "Expiré"           |
| `type`       | `oauth2` → "OAuth2" · `apiKey` → "Clé d’API" · `basic` → "Basique" · `bearer` → "Bearer" |
| `tokenCount` | `0` → "Aucun jeton" · `1` → "1 utilisateur" · `N` → "N utilisateurs"                     |

**Per-row action gating** (the actions' `visibleWhen`):

| Row state                                      | Affordance(s)                   |
| ---------------------------------------------- | ------------------------------- |
| non-`oauth2` (apiKey / basic / bearer)         | none — a static "—"             |
| `oauth2`, no tokens (`tokenCount === 0`)       | "Connecter" only                |
| `oauth2`, tokens + `active`                    | "Déconnecter" only              |
| `oauth2`, tokens + `expiring-soon` / `expired` | "Reconnecter" (+ "Déconnecter") |

A non-`oauth2` connection holds a static secret and has nothing to connect; an
`oauth2` connection without tokens has not been authorized (→ connect); one whose
soonest token is expiring/expired can be re-authorized (→ reconnect); a healthy one
can only be revoked (→ disconnect). "Connecter"/"Reconnecter" POST the authorize
endpoint then navigate the browser to the returned `authorizationUrl`;
"Déconnecter" surfaces a confirm, then POSTs the disconnect endpoint.

### Why the directory is its own user story

The backend read endpoint (`US-ADMIN-CONNECTIONS-CONNECTIONS`) holds only the secret-free `GET /api/admin/connections` contract. The action endpoints (`US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`) hold the authorize/disconnect round-trip. This story owns the **directory surface** —
the config `table` that composes those endpoints into the operator's
connection roster, apart from the endpoint contracts it consumes.

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven platform must let an operator answer "which
external services is my app connected to, are their tokens healthy, and can I
re-authorize or revoke one?" — on their own server, through a uniform component
they could express in any app config. Dogfooding the directory onto the generic
`table` keeps the dashboard config code-only (ADR-022) and proves the
component is powerful enough for a real operator surface.

---

## US-ADMIN-CONSOLE-DASHBOARD-CONNECTIONS: Browse + connect/reconnect/disconnect external connections in the Data-tab Connexions directory

**As a** Sovrium admin, **I want to** browse my app's external connections — and
connect, reconnect, or disconnect each one — through a standard config `table`
bound to the connections read endpoint (with localized status/type/token-count
cells and per-row actions gated by each connection's type and token health),
**so that** the dashboard dogfoods its own components (gaining column sort and
pagination) instead of carrying a bespoke connections island, and the same
directory pattern is reusable in any app config.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-001          | The directory is a config `table` (`data-component-type="data-table"`) bound via `dataSource.system` to `GET /api/admin/connections`; the seeded rows render in a "Connexions" table                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-002          | Raw enum cells render via `valueLabels`: status `active`/`reconnect-needed` → "Active"/"Reconnect needed", type `oauth2`/`apiKey` → "OAuth2"/"API key", and, once the Tokens column is shown, tokenCount `0`/`1`/`2` → "No tokens"/"1 user"/"2 users" (render-only: the `.strict()` endpoint still returns the raw enum)                                                                                        | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-003          | `visibleWhen` gates the connect affordance: an `oauth2` row with no tokens offers "Connecter"; an `apiKey` row offers NO connect/disconnect (a static secret has nothing to connect)                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-004          | `visibleWhen` gates by token health: a healthy `oauth2` row (active tokens) offers only "Disconnect"; an `oauth2` row whose token nothing renews and which lapses within 7 days offers "Reconnect"                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-005          | "Connecter" is a `mode:'oauth'` fetch action: it POSTs `…/connections/:id/authorize` then navigates the browser to the returned provider `authorizationUrl` (the OAuth params are appended by the endpoint)                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-006          | "Déconnecter" is a `confirm`-gated fetch action: arming it surfaces an `alertdialog`, and confirming POSTs `…/connections/:id/disconnect`                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-007          | An app declaring no connections has no Connections destination: its address answers 404, like any undeclared address, and the sidebar offers no Connections row                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-REGRESSION   | An admin sees the system-source table end to end (localized cells, type/token-gated connect/reconnect/disconnect actions, the oauth connect flow, the disconnect confirm), and no Connections destination on an app declaring none                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-008          | A read-only operator sees the directory with no Connect, Reconnect or Disconnect button (the writes her tier is refused), while an admin sees them                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-009          | One Connection column names each connection as the server labels it (`slack-team · slack`, or the name alone when it is the provider's own word: `Pennylane`, `invoicing`), and there is no separate Provider column repeating half of it                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-010          | A connection with no expiry (an API key, or an OAuth2 connection nobody has connected yet) reads the muted em-dash `—` in its Expiration cell, never a blank cell, while a connection with a token still prints its date                                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-011          | Each connection says which automations use it (by the labels a person reads, never the raw objects the read returns), when one of them last called it and the error that call ended on: an unused connection names none, a connection never called has no last use and no error, and after a call that failed with a 500 its row shows the use and the error                                                    | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-012          | Tokens and Created start hidden beside the usage columns, each listed, unchecked, under View › Hide fields, so an operator can bring either back; brought back, the token count reads No tokens, 1 user and 2 users                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-013          | A connection the app renews on its own (an OAuth2 token carrying a refresh token, or a client-credentials connection) reads "Active" and says it renews automatically, never "Expiring soon", "Reconnect needed" or "Not connected", and offers no Reconnect; a client-credentials row offers no Connect or Disconnect either, while an authorization-code connection nobody has connected still offers Connect | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-014          | A row action whose request fails announces the error message to the operator, as an inline alert or a toast; the page stays where it was and the row unchanged                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-REGRESSION-2 | A read-only operator reads the directory without a write affordance                                                                                                                                                                                                                                                                                                                                             | [x]    |

### E2E spec ID → file mapping

| Spec ID range                                                             | Spec file                                           |
| ------------------------------------------------------------------------- | --------------------------------------------------- |
| ADMIN-DASHBOARD-CONNECTIONS-DATATABLE-001 .. -014 + -DATATABLE-REGRESSION | `specs/admin/console/dashboard/connections.spec.ts` |

### Implementation References

- **Surface**: `src/admin/config/pages/data/connections.ts` (`/connections`) — the directory is a `table` bound to a system source
- **Binding capability**: `dataSource.system` — `src/domain/models/app/pages/components/component-types/data/table/schema.ts` + `…/index.ts` (the `dataSource` union); the same system read-endpoint binding the Exécutions directory uses (`US-ADMIN-CONSOLE-DASHBOARD-AUTOMATIONS-RUNS` `-DATATABLE-*`)
- **Column vocabulary**: `src/domain/models/app/pages/components/component-types/data/table/columns.ts` (`FieldColumnSchema.valueLabels` render-only relabel; `ActionColumnItemSchema.visibleWhen` per-row predicate; `ActionColumnItemSchema.confirm` destructive gate)
- **Row-action vocabulary**: `src/domain/models/app/pages/components/action.ts` (`FetchActionSchema` `mode: 'oauth'` + `redirectKey`); the `mode:'oauth'` fetch-then-redirect contract is proven generically in `specs/pages/data-components/data-table/oauth-action-mode.spec.ts` (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION`)
- **Read endpoint (system source)**: `src/presentation/api/admin/connections-routes.ts` (`GET /api/admin/connections`) — backend `US-ADMIN-CONNECTIONS-CONNECTIONS`
- **Action endpoints**: `src/presentation/api/admin/connection-action-routes.ts` (`POST …/:id/authorize` → `{ authorizationUrl }`; `POST …/:id/disconnect` → `{ success: true }`) — backend `US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`
- **E2E Spec**: `specs/admin/console/dashboard/connections.spec.ts`

---

## Out of scope

- **The connection read/action endpoint contracts themselves** — `GET /api/admin/connections` is `US-ADMIN-CONNECTIONS-CONNECTIONS`; `POST …/:id/{authorize,disconnect}` are `US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`. This story consumes them.
- **The per-connection detail drawer** (the per-user token roster over `GET /api/admin/connections/:id`) : this story is the directory.
- **Exposing token secrets** — `credentials`/`accessToken`/`refreshToken` are NEVER projected (S4); the directory shows connection metadata only.

## Dependencies

- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — the Connexions page is the `connections` destination of the Données workspace.
- **`US-ADMIN-DASHBOARD-SHELL`** — the directory renders inside the persistent shell.
- **`US-ADMIN-CONNECTIONS-CONNECTIONS`** — the `GET /api/admin/connections` read endpoint the table's system source binds to.
- **`US-ADMIN-CONNECTIONS-CONNECTIONS-ACTIONS`** — the authorize/disconnect endpoints the row actions POST.
- **`US-PAGES-DATA-COMPONENTS-DATA-TABLE-OAUTH-ACTION`** — the generic `mode:'oauth'` fetch-then-redirect action the "Connecter"/"Reconnecter" gesture uses.
