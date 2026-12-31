# US-ADMIN-FORMS-ANALYTICS: Per-form analytics on the Insights half of a form's route

> **Feature Area**: Native Admin Dashboard — Data console (per-form analytics binding)
> **Schemas** (presentation layer: generic config components over the analytics endpoint, ADR-022):
>
> - Infrastructure reference (consumed, not authored) — `src/application/use-cases/admin/forms-analytics-read-operations.ts` (`GET /api/admin/forms/:formName/analytics`)
> - Presentation (generic components, no bespoke island) — `kpi` tiles bound via `dataSource.system`, plus an `area` chart and plain text cards for the figures the endpoint does not measure.
> - Config reference — `src/admin/config/pages/data/forms.ts` (`insightsPanel()` — the second half of the `/forms/:form` tab strip)
>
> **API Routes**: consumes `GET /api/admin/forms/:formName/analytics` (covered by `APP-FORMS-123`/`-124`/`-125` in `specs/forms/analytics-and-responses.spec.ts`)
> **E2E Specs**: `specs/admin/forms/analytics.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/forms/:formName/analytics` returns `{ totalCount, completionRate, dropOffByStep, submissionsPerDay, averageCompletionTime, attachmentCount }` over a configurable `?window=24h|7d|30d` window, and short-circuits to `{ disabled: true, reason: 'analytics-opted-out' }` for a form that opts out via `analytics: { enabled: false }`. The console composes it into an operator-readable region using **generic Sovrium config** — `kpi` tiles bound via `dataSource.system`, no bespoke island — so a real operator sees a form's analytics without curling the endpoint.

The forms-list and forms-detail endpoints (`US-ADMIN-FORMS-LIST`) surface only the aggregate `metadata.submissionCount`; the per-form completion and per-day figures live behind `/analytics`. It is operational record **DATA** (read-only analytics), not config editing — config is edited in `app.ts`/`app.yaml`.

### Where the panel lives: the Insights half of the form's route

A form's route is `/_admin/submissions/:formName`, and it carries a sub-view strip with two halves:

| Half         | Address                                    | Body                                          |
| ------------ | ------------------------------------------ | --------------------------------------------- |
| **Inbox**    | `/_admin/submissions/{name}` (the default) | the toolbar, the submissions feed, the drawer |
| **Insights** | `/_admin/submissions/{name}?tab=insights`  | the analytics panel this story owns           |

The strip resolves **server-side**, so only the addressed half is in the response: a bare `/_admin/submissions/{name}` carries no metrics region at all. The ordering is deliberate: an operator opens a form's surface to read what came in.

The strip itself, the bare-collection redirect and the breadcrumb are **not this story's**: they belong to [`US-ADMIN-CONSOLE-DASHBOARD-FORMS`](../console/dashboard/forms.md) and are asserted in `specs/admin/console/dashboard/forms.spec.ts`. This story owns the analytics **binding** on the Insights half — that the endpoint is consulted for the right form, that its figures reach the right tiles, and that an opted-out form degrades calmly.

### What the panel shows

`region "Form metrics"` carries what the endpoint actually **measures**:

- a **`Submissions`** KPI card whose value is the analytics `totalCount`,
- a **`Completion rate`** KPI card reading `completionRate` (a 0–1 ratio the tile renders as a whole percent via `scale: '100'`), and
- a **submissions series**, one point per day, from `submissionsPerDay`.

`region "Figures not measured yet"` names the four the endpoint does **not** measure — **Conversion rate**, **Average completion time**, **Attachments** and **Drop-off per step** — each as a card reading `not measured`, with a line saying why. None carries a number.

That absence is the point. The handler returns a literal `0` for average completion time, a documented placeholder `0` for attachments, and `droppedCount: 0` for every declared step. A tile bound to any of them would print a NUMBER, and a number is a claim: "the average form takes zero seconds" and "no attachment was ever uploaded" are both false, and neither is distinguishable from a true zero once rendered. Conversion rate is the same case for a different reason — Sovrium has no view/impression counter to divide submissions by. So the unmeasured four are named in words and kept on the page, because their absence is itself operational information: an operator asking "how long does my form take?" gets "that is not measured yet" rather than concluding they missed it.

### Opt-out behavior

A form declared with `analytics: { enabled: false }` makes `/analytics` return `{ disabled: true, reason: 'analytics-opted-out' }`. Every bound figure then resolves to nothing and the `kpi` tile degrades to the neutral em-dash `—` — **not** to `0`, which would be a measurement this form never took. A genuine fetch failure degrades to the same calm state, so the panel never shows a raw error to the operator. The submissions inbox on the other half is unaffected by the opt-out, exactly as `APP-FORMS-125` proves at the API layer.

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven platform must let an operator answer "is this form receiving traffic, or is it silently misconfigured?" from one coherent surface — without an external form-backend SaaS and without curling an admin endpoint by hand. This story puts the analytics in front of the operator, composed with generic Sovrium config rather than bespoke code.

---

## US-ADMIN-FORMS-ANALYTICS: Read a form's analytics on the Insights half of its route

**As a** Sovrium admin, **I want to** cross to a form's Insights half and read the analytics the platform computes — with the figures it does not measure named as unmeasured rather than shown as zero — **so that** I can tell at a glance whether a form is receiving traffic or is silently misconfigured, without curling the admin endpoint or leaving the data console.

### Behavior contract

| Concern            | Contract                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Panel address      | The panel is the **Insights** half of the form's route, at `/_admin/submissions/{name}?tab=insights`; the strip resolves server-side, so the Inbox half carries none |
| Backend consumed   | The panel loads `GET /api/admin/forms/:formName/analytics` scoped to the form named in the route                                                                     |
| When it is read    | On the Insights half only — the Inbox half declares no analytics data source, so the endpoint is consulted on the crossing, not on the landing                       |
| Measured figures   | `region "Form metrics"`: a `Submissions` KPI = `totalCount`, a `Completion rate` KPI = `completionRate` as a whole percent, and a per-day submissions series         |
| Unmeasured figures | `region "Figures not measured yet"`: `Conversion rate`, `Average completion time`, `Attachments`, `Drop-off per step` — each reading `not measured`, no number       |
| Opt-out form       | A form with `analytics: { enabled: false }` (endpoint → `{ disabled: true }`) renders the panel with `Submissions` as the neutral em-dash `—` — calm, not an error   |
| Fetch failure      | A non-OK `/analytics` response degrades to the same em-dash calm state (no raw error region, no `alert`)                                                             |

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                    | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-FORMS-ANALYTICS-002        | The Insights half loads `GET /api/admin/forms/:formName/analytics` scoped to the form named in the route: the request fires for THAT form name when the half is addressed                                                                                                                    | ✅     |
| ADMIN-FORMS-ANALYTICS-003        | The `Submissions` KPI card reflects the analytics `totalCount` for that form. Read through the tile's own `data-component="kpi"` / `data-role="kpi-value"` pair, so the figure is tied to the label it belongs to rather than to whichever node in the panel happens to hold the same digits | ✅     |
| ADMIN-FORMS-ANALYTICS-005        | A form declared with `analytics: { enabled: false }` renders the panel calmly: the `Submissions` KPI degrades to the neutral em-dash `—` (absent `totalCount`, not a misleading `0`), the unmeasured figures still read `not measured`, and no `alert` region appears                        | ✅     |
| ADMIN-FORMS-ANALYTICS-006        | `GET /api/admin/forms/:formName/analytics?window=7d` answers `submissionsPerDay` with one entry per UTC day of the window, consecutive and ending on today, once the window holds a submission (days with none read `count: 0`), and with `[]` while the window holds none                   | ✅     |
| ADMIN-FORMS-ANALYTICS-007        | The Insights per-day chart (`Submissions over time`) draws horizontal grid rules behind its values and no vertical ones                                                                                                                                                                      | ✅     |
| ADMIN-FORMS-ANALYTICS-008        | Opening the Insights tab issues exactly ONE request to `/api/admin/forms/:formName/analytics`, whatever its query string: the KPI tiles and the per-day chart share that one read                                                                                                            | ✅     |
| ADMIN-FORMS-ANALYTICS-REGRESSION | An admin re-selects the form already on screen (a deliberate no-op), crosses to Insights so the scoped `/analytics` read fires, reads the `Submissions` count, then selects the opted-out form from the sidebar and meets the calm em-dash panel                                             | ✅     |

> The panel's labels, the bare-collection redirect and the breadcrumb are asserted by `specs/admin/console/dashboard/forms.spec.ts`; the ids `-001` and `-004` are not used here.

### E2E spec ID → file mapping

| Spec ID range                                               | Spec file                             |
| ----------------------------------------------------------- | ------------------------------------- |
| ADMIN-FORMS-ANALYTICS-002, -003, -005 .. -008 + -REGRESSION | `specs/admin/forms/analytics.spec.ts` |

### Implementation References

- **Infrastructure (analytics backend, consumed)**: `src/application/use-cases/admin/forms-analytics-read-operations.ts` (`GET /api/admin/forms/:formName/analytics`)
- **Presentation (generic components, no bespoke island)**: `kpi` tiles bound via `dataSource.system`, an `area` chart over `submissionsPerDay`, and plain cards for the unmeasured four
- **Config (where the panel is composed)**: `src/admin/config/pages/data/forms.ts` — `insightsPanel()`, the second entry of the `/forms/:form` tab strip
- **E2E Spec**: `specs/admin/forms/analytics.spec.ts`

---

## Out of scope

- The submissions inbox itself (list / detail / CSV export) — `US-ADMIN-CONSOLE-DASHBOARD-FORMS`. It is the OTHER half of the same route; this story does not touch it.
- The tab strip, the bare-collection 302 redirect and the breadcrumb — also `US-ADMIN-CONSOLE-DASHBOARD-FORMS`, asserted in `specs/admin/console/dashboard/forms.spec.ts`.
- The analytics backend contract (`totalCount` / `completionRate` / `dropOffByStep` / `submissionsPerDay` / `averageCompletionTime` / `attachmentCount`, the `?window=` selector, the `analytics: { enabled: false }` opt-out short-circuit) — owned by `US-FORMS-ANALYTICS-AND-RESPONSES` (`docs/user-stories/as-developer/forms/analytics-and-responses.md`, `APP-FORMS-123`/`-124`/`-125`). This story CONSUMES that endpoint.
- A per-step drop-off visualization — `dropOffByStep` returns `droppedCount: 0` for every declared step, so there is nothing to draw; it is named as unmeasured instead.
- A `?window=` period selector in the panel — the tiles fetch the endpoint's default window.
- Per-form config editing — config is code-only; edit `app.ts`/`app.yaml`.

## Dependencies

- **`US-ADMIN-CONSOLE-DASHBOARD-FORMS`** — supplies the form route, its sub-view strip, and the Inbox half this panel sits beside.
- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — supplies the Data sidebar and the Submissions disclosure a form is selected from.
- **`US-ADMIN-DASHBOARD-SHELL`** — the page renders inside the persistent shell.
- **`US-FORMS-ANALYTICS-AND-RESPONSES`** — supplies the `GET /api/admin/forms/:formName/analytics` backend this panel reads.

## Implementation Notes

- This is a pure **composition** story: the panel is declared in `src/admin/config/pages/data/forms.ts`, not built in `src/`.
- The measured tiles bind through `dataSource.system` with a `valuePath`. `Completion rate` carries `kpiFormat: { type: 'percentage', options: { scale: '100' } }` because this endpoint returns a 0–1 ratio where the analytics readers return a scaled percentage; reading `scale` as "the value is already scaled" inverts it and a perfect score prints as `1%`.
- Opt-out and fetch-failure degrade to the SAME calm em-dash state by design — a `disabled` or non-OK response leaves the value path unresolved, so the tile renders `KPI_NEUTRAL_VALUE`. The opted-out form is therefore never a 404 or an error surface.
- The platform capabilities underneath are covered outside both admin trees, so they survive this console page being deleted: `APP-PAGES-KPI-SYSTEM-006` pins the calm em-dash degradation of a system-source KPI, and `APP-FORMS-123`/`-124`/`-125` pin the analytics aggregate itself.
