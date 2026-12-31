# US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS: Plausible-style page-analytics dashboard — KPIs, timeseries chart, top pages over a baked default window (Data-tab Statistiques page)

> **Feature Area**: Native Admin Dashboard — global Data-tab workspace (page analytics)
> **Schemas** (presentation-layer):
>
> - API reference — `src/domain/models/api/analytics/analytics.ts` (`analyticsCollectSchema`, `analyticsQuerySchema` — the `from`/`to`/`granularity` window)
> - Infrastructure reference — `src/presentation/api/analytics/routes.ts` (`GET /api/analytics/overview`, `GET /api/analytics/pages`, `POST /api/analytics/collect`); gated on `app.analytics` (the whole `/api/analytics/*` group is registered ONLY when the app declares an `analytics` block — absent → 404)
> - Config reference — `src/admin/config/pages/data/pages.ts` (`/pages`)
> - Component reference — the shared chart island, drawn with recharts inside shadcn's chart container (theme-token colors)
>
> **API Routes**: consumes `GET /api/analytics/overview?from&to&granularity` and `GET /api/analytics/pages?from&to` (admin-only reads), plus `POST /api/analytics/collect` (public, used to seed views in specs)
> **E2E Specs**: `specs/admin/console/dashboard/pages-analytics.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The Données-tab **Statistiques** page is a **Plausible-style page-analytics dashboard** — the operator's window onto how their app's pages are consumed (views, unique visitors, sessions, top pages, audience over time). It lives at `/_admin/analytics` and is a **flat** dashboard (audience is app-wide, not per-object) — distinct from the per-page `US-ADMIN-DASHBOARD-PAGES` Analytique tab (which slices one page). It reads the page-view analytics backend:

1. **Window (fixed default)** — the dashboard reads a **baked default 30-day window** (`from`/`to`/`granularity` resolved into each system read at config-build time). The page has no period selector.
2. **KPI strip** — a `region "Indicateurs d’audience"` over `GET /api/analytics/overview?from&to&granularity` → Pages vues / Visiteurs uniques / Sessions for the window.
3. **Timeseries chart** — an `img "Évolution de l’audience"` over the overview `timeSeries`, reusing the platform `MultiAreaChart` (theme-token colors, never hardcoded hex).
4. **Top-pages table** — a `table "Pages les plus consultées"` over `GET /api/analytics/pages?from&to` → the most-viewed paths (Page / Vues / Visiteurs).
5. **Disabled state** — on an app that declares **no `analytics` block**, Analytics opens on a card saying so and naming the exact key to add, and sends no audience read.
6. **Empty state** — an analytics-enabled app with no recorded views on the period shows a calm `region "Aucune donnée"` ("Aucune visite sur la période"), distinct from the disabled state.

Every read is a stock analytics-route endpoint, gated on the app's `analytics` block.

### Why the page composes the analytics backend gate (disabled vs empty)

The page distinguishes two calm "no chart" outcomes that look similar but mean different things:

- **Disabled** — the app declares no `analytics` block, so the `/api/analytics/*` group is not registered and the overview 404s. The fix is configuration: enable `analytics` in the app config. The disabled-state spec therefore boots an app **without** an `analytics` block.
- **Empty** (`region "Aucune donnée"`) — analytics **is** enabled (the overview returns 200) but no views have been recorded on the selected window. The fix is time/traffic, not configuration. The empty-state spec boots `analytics: true` with no recorded views; the populated specs seed views via the public `POST /api/analytics/collect`.

Keeping the two distinct keeps the operator's mental model legible: a 404 means "turn it on", an empty 200 means "wait for the first visit".

### Distinct from the per-page Analytique tab

This flat, app-wide page-analytics dashboard is **distinct from `US-ADMIN-DASHBOARD-PAGES`**, whose Analytique tab slices a single page over the same `/api/analytics/pages` endpoint. The two are different altitudes over the same backend:

| Surface                                             | Scope                             | Route                 | Backend                               |
| --------------------------------------------------- | --------------------------------- | --------------------- | ------------------------------------- |
| `US-ADMIN-DASHBOARD-PAGES`                          | One page's Analytique tab         | `/_admin/pages/:page` | `GET /api/analytics/pages`            |
| `US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS` (this) | App-wide audience, flat dashboard | `/_admin/analytics`   | `GET /api/analytics/{overview,pages}` |

### Vision alignment (docs/vision/VISION.md)

A self-hosted app must let its operator see how it is used — without shipping visitor data to a third-party analytics SaaS. Reusing Sovrium's own, privacy-respecting page-view analytics (Do-Not-Track aware, retention-bounded) keeps audience measurement sovereign and config-driven: enabling it is one `analytics` flag in the app config, and the dashboard the operator already runs reads it back.

---

## US-ADMIN-CONSOLE-DASHBOARD-PAGES-ANALYTICS: Read the app's page audience (KPIs, timeseries, top pages) over a baked default window, with calm disabled / empty states

**As a** Sovrium admin, **I want to** open one flat page-analytics dashboard in the Données workspace — read my pages' views, unique visitors, sessions, audience-over-time chart, and most-consulted pages over a default 30-day window — **so that** I can understand how my app is used from the dashboard I already run, without an external analytics service, and get a clear next step when analytics is off or has no data yet.

### Behavior contract

| Concern        | Contract                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Disabled state | An app with **no `analytics` block** opens Analytics on a card saying analytics is off and naming the key to add, with no audience read                                  |
| Empty state    | An analytics-enabled app with no recorded views on the period shows the calm `region "Aucune donnée"` ("Aucune visite sur la période"), distinct from the disabled state |
| KPI strip      | With recorded views, the `region "Indicateurs d’audience"` reads `GET /api/analytics/overview` → Pages vues / Visiteurs uniques / Sessions                               |
| Chart          | With recorded views, the `img "Évolution de l’audience"` timeseries renders                                                                                              |
| Top pages      | With recorded views, the `table "Pages les plus consultées"` reads `GET /api/analytics/pages` and lists the consulted paths                                              |
| Window         | All reads use a baked default 30-day window (`from`/`to`/`granularity`)                                                                                                  |
| Shell          | The page renders inside the persistent shell with the Données tab and the `data-nav-analytics` sidebar row active                                                        |
| Audience reach | The audience — and every `/api/analytics/*` read behind it — exists only for a caller holding `administer-accounts` on a host that declares `analytics`                  |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                   | Status |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-001        | An app WITHOUT analytics opens Analytics on a painted notice under its title that analytics is off, naming the `analytics: true` key, with no tab strip, no audience and no Footprint body, and no `/api/analytics/*` read, inside the shell, with the Analytics sidebar row current                        | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-002        | An analytics-enabled app with no recorded views shows the calm `region "Aucune donnée"` empty state (not the disabled state), whose sentence names its window: `No visits in the last 30 days`, never `in this period`, since the page has no period rail                                                   | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-003        | With recorded views, the KPI strip `region "Indicateurs d’audience"` reads `GET /api/analytics/overview` and shows Pages vues / Visiteurs uniques / Sessions                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-004        | With recorded views, the timeseries chart `img "Évolution de l’audience"` renders                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-005        | With recorded views, the `table "Pages les plus consultées"` reads `GET /api/analytics/pages` and lists the consulted paths                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-REGRESSION | An admin reads the Footprint half alone on a no-analytics app, then on an analytics app confirms the empty state, reads the KPIs + chart + top pages over the baked window and moves between the halves; a read-only operator then reads the Footprint half alone                                           | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-006        | On a host that declares analytics, an admin reads the audience straight away: no sub-view strip, and no Footprint region on the page (Footprint is its own page, `/_admin/footprint`)                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-007        | `?tab=footprint`, an address from when the page had tabs, answers 200 and simply opens Analytics on its audience; the Footprint body is on its own page                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-008        | A `?tab=` value the page no longer reads still answers 200 and opens the audience, never a 404 for an old bookmark                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-009        | The route is served under the `/_admin` mount (`/pages` unprefixed 404s: it belongs to the host app), and every console link the page renders keeps the mount prefix                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-010        | A console operator without `administer-accounts` reads Analytics with no audience on an analytics app (no strip, no audience region, no refusal text), and the page asks none of the audience readers that would refuse her, while an admin on the same app reads the audience (control)                    | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-011        | The `Audience trend` chart draws horizontal grid rules behind its values and no vertical ones                                                                                                                                                                                                               | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-012        | On an app declaring analytics, the page is the audience and draws no tab strip                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-013        | On an app with analytics off, the page opens on a card saying so and naming the exact key to add, and asks the audience readers for nothing                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-014        | An empty list of the audience says what will fill it, under the fact that it is empty: one visit with no campaign tag leaves the campaign list reading "No tagged campaigns in the last 30 days." over where a campaign comes from (the referrer list draws that visit as a direct one, so it is not empty) | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-015        | On an app with the default `audience-only` analytics profile, the audience figures and the top-pages counts read rounded to the tens, as the reports answer them                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-016        | On an app with the default `audience-only` analytics profile, the event log lists the custom events and no page view, shows no error, and the page receives no refused events read                                                                                                                          | ✅     |

### No tabs (`-012` .. `-014`)

Footprint is a page of its own, so Analytics is the audience alone. With analytics on, it draws no strip; with analytics off, it opens on a card naming the exact key to add (`analytics: true`, the top-level boolean), and sends no audience read.

### E2E spec ID → file mapping

| Spec ID range                                             | Spec file                                               |
| --------------------------------------------------------- | ------------------------------------------------------- |
| ADMIN-DASHBOARD-PAGES-ANALYTICS-001 .. -016 + -REGRESSION | `specs/admin/console/dashboard/pages-analytics.spec.ts` |

### Implementation References

- **Surface**: `src/admin/config/pages/data/pages.ts` (`/pages`)
- **Routing**: declared by the page itself (`path: '/pages'`); the console is mounted under `/_admin` by `src/application/use-cases/admin/embedded-app-mount.ts`
- **Islands**: none of its own — the page declares generic `kpi` and `chart` components bound to system sources
- **Backend**: `src/presentation/api/analytics/routes.ts` (`GET /api/analytics/overview`, `GET /api/analytics/pages`, `POST /api/analytics/collect`)
- **E2E Spec**: `specs/admin/console/dashboard/pages-analytics.spec.ts`

---

## Out of scope

- The per-page Analytique tab (one page's stats) — `US-ADMIN-DASHBOARD-PAGES`.
- The analytics backend contracts themselves (collect schema, overview/pages query shapes, RBAC, retention, Do-Not-Track) — they ship with the analytics feature (`US-ANALYTICS-PAGE-ANALYTICS`); this US consumes them.
- Traffic sources / UTM breakdowns / device split — out of scope for this page (views / visitors / sessions / top pages only).
- Enabling the `analytics` block itself — that is app configuration (the disabled state tells the operator to do it); editing config is the Config tab's job.

## Dependencies

- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — the Statistiques page is the `pages` destination of the Données workspace (`data-nav-analytics` row, at `/_admin/analytics`; `/_admin/pages` answers 301 there).
- **`US-ADMIN-DASHBOARD-SHELL`** — the page renders inside the persistent shell.
- **`US-ANALYTICS-PAGE-ANALYTICS`** — the page-view analytics backend (`/api/analytics/{collect,overview,pages}`), gated on the app's `analytics` block.
- **`US-USER-MGMT-ADMIN-BOOTSTRAP`** — an admin must exist to reach the analytics reads (admin-only).

## Implementation Notes

- The whole `/api/analytics/*` group is registered ONLY when the app declares an `analytics` block; absent → every endpoint 404s, the **disabled** state. The **empty** state is a successful (200) overview with no recorded views. The disabled-state spec therefore boots an app without `analytics`; the populated/empty specs boot `analytics: true`.
- Both reads require a `from`/`to` window + `granularity`; the page uses a **fixed default 30-day, day-granular window** (`US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW`), and the backend returns pre-bucketed series.
- The overview and pages reads are admin-only; the public `POST /api/analytics/collect { p, t?, sw?, sh? }` (204) is used by specs to seed views deterministically before signing in as the admin.
- The chart binds its two series to **theme tokens** (`var(--color-warmth)` / `var(--color-primary)`), never hardcoded hex, so it re-themes with the app.
