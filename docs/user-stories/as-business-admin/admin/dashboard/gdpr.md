# US-ADMIN-DASHBOARD-GDPR: Admin GDPR page — self-service export, erasure (hard-delete), and cancel of the admin's own account

> **Feature Area**: Native Admin Dashboard — Cross-cutting management pages (Données & RGPD)
> **Schemas**:
>
> - Session binding — `src/domain/models/app/pages/components/session-binding.ts` (`session: email` / the `$session.email` token)
> - Confirm gate — `src/domain/models/app/pages/components/confirm-gate.ts` (`ConfirmGateSchema` — the object `confirm` with `role: alertdialog`, a type-to-confirm `input.matchValue: $session.email`, and `confirmLabel`)
> - Action — `src/domain/models/app/pages/components/action.ts` (`FetchActionSchema` — `mode: download`/`filename`, `onSuccess.status`/`onSuccess.refetch`, confirm-gated `fetch`)
> - Data-table — `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (`dataSource.system`, the `relative-time` column format, `emptyMessage`)
> - API — `src/domain/models/api/auth/account/account.ts` (`accountDeleteRequestSchema` — the `{ confirm: true }` / `{ cancel: true }` shapes; `accountPendingErasureResponseSchema` — the `{ items: [...] }` envelope)
> - Routes — `src/presentation/api/auth/account-routes.ts`
>
> **API Routes**: `GET /api/account/export` (export), `POST /api/account/delete` (erase / cancel), and `GET /api/account/pending-erasure` (the pending rows); all session-bound to the signed-in admin
> **E2E Specs**: `specs/admin/dashboard/gdpr.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The Data and GDPR page is the signed-in admin's **self-service** GDPR console: export and erase the admin's **own** account, over the self-service account endpoints. Every endpoint (`GET /api/account/export`, `POST /api/account/delete`, `GET /api/account/pending-erasure`) is **session-bound to the caller**: it operates on the signed-in admin's own account, not on an arbitrary other user.

### Generic config

The page is composed from the same page vocabulary every Sovrium app has:

1. **Identity** — a **session-bound `text`** (`session: email` / the `$session.email` token), rendering the signed-in operator's OWN email (`US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT`).
2. **Export (own account)** — a standalone `button` whose config `fetch` action is `mode: download` to `GET /api/account/export` (a native `mon-compte.json` download, GDPR Art. 15/20) with a persistent `onSuccess.status` (`…-FETCH-BUTTON` + `…-ACTION-EFFECTS`).
3. **Erasure / hard-delete (own account)** — a destructive `button` whose object `confirm` is a **type-to-confirm** gate (`role: alertdialog`, `input.matchValue: $session.email`, confirm disabled until the operator retypes their own email) over a config `fetch` POST `/api/account/delete { confirm: true }`, which schedules a definitive, irreversible hard-delete after a **7-day grace** (S5), with a persistent `onSuccess.status` (`…-CONFIRM-OBJECT` + `…-ACTION-EFFECTS`).
4. **Pending state + cancel (own account)** — a **system-source `table`** bound to `GET /api/account/pending-erasure` (`rowsKey: items`), with a `relative-time` due column, an `emptyMessage`, and a per-row Cancel erasure action POST `/api/account/delete { cancel: true }` (confirm-gated) that `onSuccess.refetch`es the table back to empty.

### After an erasure request, the page shows a status, not a refreshed table

Scheduling an erasure (`POST /api/account/delete { confirm: true }`) **revokes every caller session** by design (`API-ACCOUNT-DELETE-003`), so the session that requested it can no longer read `GET /api/account/pending-erasure`. Therefore:

- After confirming an erasure, the page paints the **persistent `onSuccess.status`** region only (`ADMIN-DASHBOARD-GDPR-004`).
- The pending table and its **cancel** path (`ADMIN-DASHBOARD-GDPR-005`) are exercised by **seeding** a pending erasure via the API then **signing in again** — cancel does **not** revoke the session, so its `onSuccess.refetch` back to empty is observable.

The pending-erasure API state itself (schedule → exactly one item → cancel → empty; unauth 401) is covered by `specs/account/pending-erasure.spec.ts`.

### Hard-delete, not soft-delete (S5)

GDPR Art. 17 erasure must remove the data, not flag it — the platform's account-erasure path (`POST /api/account/delete` + the `purge-due` scheduler) is a real hard-delete on a 7-day grace, distinct from the soft-delete default that governs ordinary records. The page states this irreversibility in its copy and in the destructive confirm, so the admin is never misled that an erased account is restorable from trash.

### Self-service scope (own account only)

The page acts on the **signed-in admin's own account**. Exporting or erasing somebody else's is done from that person's page (`US-ADMIN-DASHBOARD-AUTH-ENDUSERS`).

### Vision alignment (docs/vision/VISION.md)

A self-hosted, sovereign platform must let an operator honor their own right of access (export), right to erasure (hard-delete), and right to withdraw an erasure during the grace window (cancel) on their own server, without an external privacy-ops service — and must do so honestly: erasure is irreversible after the grace window, gated by an explicit type-to-confirm, and cancellable while pending. Building the page from generic config keeps that compliance behavior expressible in ANY Sovrium app.

---

## US-ADMIN-DASHBOARD-GDPR: Export your data, request an irreversible erasure with a grace window, and cancel it while pending, all through generic config

**As a** Sovrium admin, **I want to** export my own account data as a JSON archive, request an irreversible erasure of my own account that hard-deletes after a 7-day grace period (behind a type-to-confirm), see my pending erasure with its scheduled date, and cancel a pending erasure during the grace window — all through the dashboard's own generic config vocabulary — **so that** I can honor my own GDPR access, erasure, and withdrawal rights from the dashboard, safely and honestly, and the same capabilities are available to any Sovrium app.

### Behavior contract

| Concern             | Contract                                                                                                                                                                                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surface             | `/_admin/gdpr` is generic config inside the shell                                                                                                                                                                                                         |
| Identity (own)      | A session-bound `text` (`session: email`) renders the signed-in operator's OWN email                                                                                                                                                                      |
| Structure (a11y)    | An `h1` (the account's own name) then one `h2` per row, inside the page's ONE `region` — no per-card landmark, and no tinted erase zone: irreversibility is carried by the destructive CONTROL and its gate                                               |
| Export (own)        | A standalone `button`'s config `fetch` action is `mode: download` to `GET /api/account/export` (native `mon-compte.json`) and paints a persistent `role="status"` "Export généré"                                                                         |
| Erasure (hard, own) | A destructive `button`'s object `confirm` is a type-to-confirm `alertdialog` (`input.matchValue: $session.email`, "Effacer" disabled until the own email is retyped) over a config `fetch` POST `/api/account/delete { confirm: true }` (7-day grace, S5) |
| Post-erase status   | Confirming the erasure paints a persistent `role="status"` "Suppression planifiée" — **STATUS ONLY** (the session is revoked by design; the pending table is not re-asserted in that flow)                                                                |
| Pending state (own) | A seeded pending erasure renders in a generic system-source `table` (`GET /api/account/pending-erasure`, `rowsKey: items`) with a `relative-time` échéance                                                                                                |
| Cancel (own)        | A per-row "Annuler" confirm-gated config `fetch` action POSTs `/api/account/delete { cancel: true }` and `onSuccess.refetch`es the table back to empty (cancel does not revoke the session)                                                               |
| Grace window        | The page's copy states the 7-day grace + irreversibility (S5), distinct from ordinary record soft-delete                                                                                                                                                  |
| Export parity       | `GET /api/account/export` returns the caller's own data (profile + sessions + accounts + authoredRecords) on BOTH Postgres and SQLite                                                                                                                     |

### Acceptance Criteria

> Spec ID `-006` is retired: the identity is part of `-001`.

| Spec ID                         | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-GDPR-001        | `/_admin/gdpr` is generic config: a session-bound `text` (`session: email`) shows the operator's OWN email; each action is NAMED by its own `h2` one level under that name, inside the page's ONE `region` (no per-card landmark); the erase CONTROL is painted destructive while the export one is not; and the export + erase affordances render, with the erase row stating the 7-day grace ("Scheduled in 7 days. You can cancel until then from this page.") and then the point of no return ("After that, your account and your data are deleted for good. They can’t be restored.") (S5) | ✅     |
| ADMIN-DASHBOARD-GDPR-002        | Exporting is a config `fetch` action with `mode: download` to `GET /api/account/export` (native `mon-compte.json`) that ALSO paints a persistent `role="status"` "Export ready. The download has started." (the download + the status fire from one click)                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-GDPR-003        | Requesting an erasure opens a MODAL type-to-confirm `role="alertdialog"` "Erase your account?" with focus moved inside, its email field labelled in visible text ("Type your email address to confirm"), and its body stating the erasure is final once it runs. Its "Request erasure" affordance stays disabled until the operator retypes their OWN email (`$session.email`); Escape dismisses it without requesting the erasure                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-GDPR-004        | Confirming the erasure fires the config `fetch` action POSTing `/api/account/delete { confirm: true }` (hard-delete, 7-day grace, S5) and paints a persistent `role="status"` "Suppression planifiée". This is **STATUS ONLY** (session revoked by design; the pending table is not re-asserted here)                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-GDPR-005        | A SEEDED pending erasure renders in a generic system-source `table` (`GET /api/account/pending-erasure`, `relative-time` échéance); its per-row "Cancel erasure" config `fetch` action, gated by a "Cancel your erasure request?" confirm, POSTs `/api/account/delete { cancel: true }` and `onSuccess.refetch`es the table back to empty                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-GDPR-007        | `GET /api/account/export` returns the caller's own data (profile + sessions + accounts + authoredRecords) on BOTH Postgres and SQLite: the `eachDialect` guard for the authored-record discovery introspection path                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-GDPR-008        | The erasure row and its confirm say the same thing: scheduled in seven days and cancellable until then, then final, and Cancel sits left of the verb                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-GDPR-009        | While an erasure is pending the page offers only Cancel erasure, whose confirm says the account stays, and Request erasure returns once it is cancelled, without a reload                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-GDPR-010        | A one-row requests table carries no count line, and a finished export says so in one plain line                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-GDPR-REGRESSION | An admin opens the RGPD page (session-bound identity email + export/erase affordances + grace callout), exports (`mode: download` `mon-compte.json` + status), requests an erasure (type-to-confirm `alertdialog` → POST `{ confirm }`) that paints the scheduled status, then re-signs-in to see + cancel the pending erasure                                                                                                                                                                                                                                                                  | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                | Spec file                            |
| ------------------------------------------------------------ | ------------------------------------ |
| ADMIN-DASHBOARD-GDPR-001 .. -005, -007 .. -010 + -REGRESSION | `specs/admin/dashboard/gdpr.spec.ts` |

### Implementation References

- **Session binding (identity)**: `src/domain/models/app/pages/components/session-binding.ts`; generic capability `US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-SESSION-TEXT` (`specs/pages/interactivity/interactive-patterns/session-bound-text.spec.ts`)
- **Confirm gate (erase)**: `src/domain/models/app/pages/components/confirm-gate.ts` (`ConfirmGateSchema` — `role`/`input.matchValue`/`confirmLabel`; `role` and `input` are orthogonal); generic capability `US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-CONFIRM-OBJECT` (`specs/pages/interactivity/interactive-patterns/object-form-confirm-gate.spec.ts`)
- **Fetch action (export/erase/cancel)**: `src/domain/models/app/pages/components/action.ts`; generic capabilities `…-FETCH-BUTTON` (`standalone-button-fetch-action.spec.ts`) + `…-ACTION-EFFECTS` (`action-onsuccess-client-state-effects.spec.ts`)
- **Data-table (pending)**: `src/domain/models/app/pages/components/component-types/data/table/schema.ts` (`dataSource.system` + `relative-time` + `emptyMessage`)
- **Endpoints**: `src/presentation/api/auth/account-routes.ts` (`GET /api/account/export`, `POST /api/account/delete` with `{ confirm }` / `{ cancel }`, `GET /api/account/pending-erasure`, `POST /api/account/purge-due`)
- **Page**: `src/admin/config/pages/gdpr.ts` (`/gdpr`)
- **E2E Spec**: `specs/admin/dashboard/gdpr.spec.ts`

---

## Out of scope

- **Exporting or erasing another account** — an administrator does it from that person's page (`US-ADMIN-DASHBOARD-DATA-USERS-EXPORT`, `US-ADMIN-DASHBOARD-DATA-USERS-ACCOUNT`).
- The purge scheduler itself (`POST /api/account/purge-due`) and its cadence; this page relies on it but does not drive it.
- The exact contents/format of the export archive — defined by `GET /api/account/export`; this story asserts the endpoint is consulted and the archive surfaced, not its field-by-field shape.

## Dependencies

- **`US-ADMIN-DASHBOARD-SHELL`** — the page renders inside the shell.
- **Generic page vocabulary** — `SESSION-TEXT` (identity), `CONFIRM-OBJECT` (type-to-confirm erase), `FETCH-BUTTON` + `ACTION-EFFECTS` (export/erase/cancel gestures), and the `table` `dataSource.system` + `relative-time` column format (pending table).
- **Authentication** — export/erasure/cancel operate on the authenticated admin's own account session; the page is admin-gated.

## Implementation Notes

- The page never silently soft-deletes the account — erasure is the hard-delete path (S5), distinct in copy from ordinary record trash. The confirm states the grace window and the irreversibility.
- **No `onSuccess.refetch` on the erase action**: the erase revokes the session, so a refetch would be an unauthenticated read.
- **Headings name the actions; the CONTROL marks the irreversible one.** `/gdpr` and `/profile` are one settings cluster split across two routes, written to the same row shape, which draws every row label as an `h2`, so the page reads `h1` (the account's own name) then one `h2` per row. The page keeps ONE landmark, the `<section>` that holds the rows: on a four-row page a `region` per row would make the landmark list the page, and `/profile`'s rows already name their own `<form>`. The irreversibility is on the control: the erase button names the destructive tone in front of the type-to-confirm `alertdialog`, and `ADMIN-DASHBOARD-GDPR-001` reads its computed colour off `#gdpr-erase-btn` versus `#gdpr-export-btn`. The reading is a computed colour rather than a class check because a class the theme never mints stays in the class attribute and emits no rule, so every markup-level check passes over an unpainted control.
