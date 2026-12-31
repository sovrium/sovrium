# KPI Card Component

> **Feature Area**: Pages - KPI Data Visualization
> **Schema**: `src/domain/models/app/pages/components/index.ts#kpi`
> **E2E Specs**: `specs/pages/data-components/data-kpi/`

---

## Overview

Sovrium pages can include KPI (Key Performance Indicator) card components that display aggregate metrics from table data. KPI cards show a single headline number (count, sum, average, min, max) with optional formatting, trend comparison, icons, and conditional coloring. Multiple KPI cards compose into responsive grid layouts for dashboard-style pages. The KPI card is a page section component (`type: 'kpi'`) that reuses the existing `DataSourceSchema` for data binding.

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-001: KPI Card

**As a** developer,
**I want to** add a KPI card to a page that displays an aggregate metric from table data,
**so that** users can see key business metrics at a glance with formatting and trend indicators.

### Configuration

```yaml
pages:
  # Simple KPI card with count
  - name: dashboard
    path: /dashboard
    components:
      - type: kpi
        label: Total Orders
        dataSource:
          table: orders
        kpiAggregate:
          function: count
        kpiFormat:
          type: number
        icon: shopping-cart

  # KPI with currency formatting, trend, and sparkline
  - name: sales-overview
    path: /sales
    components:
      - type: kpi
        label: Monthly Revenue
        dataSource:
          table: orders
          filter:
            - field: status
              operator: eq
              value: completed
        kpiAggregate:
          function: sum
          field: amount
        kpiFormat:
          type: currency
          options:
            currency: USD
        icon: dollar-sign
        trend:
          comparisonPeriod: previousMonth
          direction: up
          changePercent: 12.5
          color: green
        sparkline:
          field: amount
          groupBy: createdAt
          interval: day
          days: 30

  # KPI with percentage and threshold coloring
  - name: metrics
    path: /metrics
    components:
      - type: kpi
        label: Conversion Rate
        dataSource:
          table: visitors
        kpiAggregate:
          function: avg
          field: conversionRate
        kpiFormat:
          type: percentage
        icon: target
        thresholds:
          - value: 5
            color: red
          - value: 10
            color: yellow
          - value: 20
            color: green
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                                                                    | Status |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-001                   | `type: 'kpi'` is a valid component type in page components                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-KPI-002                   | `dataSource` with `aggregate` (count/sum/avg/min/max) computes metric value                                                                                                                                                                                                  | ✅     |
| APP-PAGES-KPI-003                   | `label` displays descriptive text above the metric value                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-KPI-004                   | `format.type` (number/currency/percentage/compact) controls display format                                                                                                                                                                                                   | ✅     |
| APP-PAGES-KPI-005                   | `icon` renders a Lucide icon name alongside the metric                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-KPI-006                   | `trend` shows comparison arrow (up/down), percentage change, and color                                                                                                                                                                                                       | ✅     |
| APP-PAGES-KPI-013                   | A metric takes a threshold's colour only once it meets that boundary                                                                                                                                                                                                         | ✅     |
| APP-PAGES-KPI-014                   | A threshold colour outside the drawable vocabulary is refused                                                                                                                                                                                                                | ✅     |
| APP-PAGES-KPI-016                   | A number format applies its declared options and the page language to the metric                                                                                                                                                                                             | ✅     |
| APP-PAGES-KPI-CARD-REGRESSION       | User can complete full KPI card workflow                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-KPI-CARD-REGRESSION-2     | A French operator reads KPI figures formatted as declared                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-KPI-017                   | A currency KPI over a whole-euro field reads grouped euros with no cents                                                                                                                                                                                                     | ✅     |
| APP-PAGES-KPI-018                   | A currency KPI on a French page groups and places the euro the French way                                                                                                                                                                                                    | ✅     |
| APP-PAGES-KPI-019                   | A compact KPI on a French page reads the French compact form                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-KPI-020                   | A currency KPI over a field with two decimals keeps its cents in the page language                                                                                                                                                                                           | ✅     |
| APP-PAGES-KPI-LOCALE-REGRESSION     | A sales lead reads pipeline KPIs in the field precision and the page language                                                                                                                                                                                                | [ ]    |
| APP-PAGES-KPI-021                   | A KPI over a table the visitor may not read holds nothing of that table: no island and no field name in the page. Its label may stay, as on a public page whose visitor cannot read the records                                                                              | ✅     |
| APP-PAGES-KPI-043                   | A KPI `description` is drawn under the value as the tile legend                                                                                                                                                                                                              | ✅     |
| APP-PAGES-KPI-PERMISSION-REGRESSION | A KPI holds nothing of a table its visitor may not read                                                                                                                                                                                                                      | [ ]    |
| APP-PAGES-KPI-032                   | Name the KPI's parts as shadcn/ui's dashboard cards do (the card, its header, the label as its description, the figure as its title, the trend as a badge in its action slot, the sparkline in its content and the caption in its footer), beside the names they already had | ✅     |
| APP-PAGES-KPI-033                   | Draw a KPI on the card surface, edged by a faint ring rather than a border, with its label in the muted foreground and its figure in tabular figures                                                                                                                         | ✅     |
| APP-PAGES-KPI-034                   | While a figure its page did not carry loads, a KPI draws skeletons where its label and figure will sit, inside the same card                                                                                                                                                 | ✅     |
| APP-PAGES-KPI-035                   | The trend badge is edged by a one-pixel line in the border colour, as an outline badge is, rather than a transparent edge                                                                                                                                                    | ✅     |
| APP-PAGES-KPI-036                   | A KPI nested in a card with its card spacing zeroed draws the first letter of its label whole: nothing between the label and the KPI's edge clips it                                                                                                                         | ✅     |
| APP-PAGES-KPI-044                   | An `avg` KPI over a table holding no row shows the neutral dash, never a computed 0, while a `sum` of nothing still reads 0                                                                                                                                                  | ✅     |
| APP-PAGES-KPI-045                   | A `countDistinct` KPI shows how many different values a field holds and a `countEmpty` KPI how many records leave it empty, over every record of its data source                                                                                                             | ✅     |
| APP-PAGES-KPI-046                   | A KPI bound to a view asking `countDistinct` or `countEmpty` is refused when the config is read, naming the view and saying to bind the table instead                                                                                                                        | ✅     |
| APP-PAGES-KPI-048                   | A KPI bound to a view shows its figure over every record of the view, past the 100th, from an aggregate read of the view, never from the view's records                                                                                                                      | ✅     |

**A KPI bound to a view asks for its figure (048).** It asks the aggregate read of the view (`GET /api/tables/:table/aggregate?view=<id>`), judged by the view's own read grant, as a table-bound KPI asks the table's. `countDistinct` and `countEmpty` on a view are refused (`-046`, DEC-1651).

**Distinct and empty counts (045).** A column-statistics panel reads, beside the sum and the median, how many different values a column holds and how many records leave it empty. `kpiAggregate.function` takes `countDistinct` and `countEmpty`, both requiring a `field`, read from the aggregate read like every other KPI figure, over the reader's own rows: over seven orders from four customers, two of them with no coupon, the cards read `4` and `2`, and over no record they read `0`, never the neutral dash. Neither joins the table footer's functions. Shape and reasons: DEC-1562. The two functions on a view-bound KPI are refused when the config is read, naming the view and saying to bind the table instead (`-046`).

**Format options and language (016).** `options` are the `Intl.NumberFormat` options they name, and the page language decides the separators.

**Currency and compact follow the field and the page (017–020).** A currency tile shows the summed field's precision — whole euros stay whole, cents stay cents — and both formats write the figure in the page language (`667 000 €`, `1,2 M` in French). A field that declares `thousandsSeparator` keeps it on any page, exactly as its column in a table does.

### On the shadcn/ui anatomy

A KPI is drawn as one of the section cards of shadcn/ui's dashboard block, and each part carries shadcn/ui's `data-slot` beside its own `data-role` (`-032`):

- `card` on the KPI's surface — the island host or the element right under it;
- `card-header`, holding `card-description` (the label, with its icon when one is declared, beside `data-role="kpi-label"`) and `card-title` (the figure, beside `data-role="kpi-value"`);
- `card-action` in the header, holding the trend as a `badge` in its outline variant with a rising or falling arrow glyph and the change, beside `data-role="kpi-trend"`. The arrow carries the direction, so colour is not its only signal;
- `card-content` holding the sparkline, which takes `kpi-sparkline` beside `data-role="sparkline"` and is stroked in the second chart colour;
- `card-footer` holding the ratio caption, beside `data-role="kpi-caption"`.

The card is drawn on the card ground and edged by a ring in the foreground colour at a tenth of its strength, never a border; the label is written in the muted foreground; the figure keeps its sans face with tabular figures, so digits of equal width line up across a row of KPIs (`-033`). A threshold colour or a tone paints the figure.

While its figure loads, the KPI keeps its card and draws a `skeleton` where the label and where the figure will sit, so the card does not change size when the figure arrives (`-034`). A KPI that cannot read its source still says so in a `role="alert"` region in the destructive colour, keeping its label.

The trend badge is shadcn's outline badge, edged by a one-pixel line in the border colour (`-035`). `-035` reads the painted edge on the page rather than the class list, so a recipe change that brings a transparent edge back fails where a reader would see it.

A KPI nested in a card does not clip its label (`-036`). base-nova's card clips its content so that a leading image takes the card's corners; a KPI holds no image, and a host that nests one in its own card zeroes the KPI's card spacing, which puts the label on the KPI's edge. `-036` reads the boxes between the label and the KPI's edge: none clips.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#kpi` → `KPIAggregateSchema`, `KPIFormatSchema`, `KPITrendSchema`, `KPIThresholdSchema`
- **Locale and precision (017–020)**: `formatKpiValue` (`src/presentation/islands/kpi/kpi-compute.ts`). The `kpi` builder in `src/presentation/render/props/type-specific-props-builder.ts` resolves the aggregated field's currency display from `app.tables` and forwards it, and the currency branch goes through `resolveCurrencyOptions` / `formatCurrencyValue(value, options, locale)` (`src/domain/kernel/format/currency-format.ts`) rather than a KPI-local formatter. `options.currency` on `kpiFormat` names the currency when it is declared.

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-002: KPI Grid Layout

**As a** developer,
**I want to** arrange multiple KPI cards in a responsive grid with optional sparklines and threshold colors,
**so that** dashboards display several metrics side-by-side that adapt to screen size.

### Configuration

```yaml
pages:
  - name: executive-dashboard
    path: /dashboard/executive
    components:
      - type: grid
        props:
          className: gap-4
        responsive:
          mobile:
            props:
              className: grid-cols-1
          sm:
            props:
              className: grid-cols-2
          lg:
            props:
              className: grid-cols-4
        children:
          - type: kpi
            label: Total Revenue
            dataSource:
              table: orders
            kpiAggregate:
              function: sum
              field: amount
            kpiFormat:
              type: currency
              options:
                currency: USD
            icon: dollar-sign
            trend:
              comparisonPeriod: previousMonth
              direction: up
              changePercent: 8.3
              color: green
            sparkline:
              field: amount
              groupBy: createdAt
              interval: day
              days: 30

          - type: kpi
            label: Active Users
            dataSource:
              table: sessions
            kpiAggregate:
              function: count
            kpiFormat:
              type: compact
            icon: users
            thresholds:
              - value: 100
                color: red
              - value: 500
                color: yellow
              - value: 1000
                color: green

          - type: kpi
            label: Avg Order Value
            dataSource:
              table: orders
            kpiAggregate:
              function: avg
              field: amount
            kpiFormat:
              type: currency
              options:
                currency: USD
            icon: trending-up
            sparkline:
              field: amount
              groupBy: createdAt
              interval: week
              days: 90

          - type: kpi
            label: Churn Rate
            dataSource:
              table: subscriptions
            kpiAggregate:
              function: avg
              field: churnRate
            kpiFormat:
              type: percentage
            icon: user-minus
            trend:
              comparisonPeriod: previousMonth
              direction: down
              changePercent: 2.1
              color: red
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                     | Status |
| ----------------------------- | ----------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-007             | Multiple KPI cards render in a responsive grid layout                         | ✅     |
| APP-PAGES-KPI-008             | Grid column count adapts per breakpoint (1 mobile, 2-4 desktop)               | ✅     |
| APP-PAGES-KPI-009             | `sparkline` renders a mini line chart showing recent trend for the metric     | ✅     |
| APP-PAGES-KPI-010             | `thresholds` apply conditional color to the metric value based on thresholds  | ✅     |
| APP-PAGES-KPI-015             | A `sparkline` on a system binding is refused outright rather than drawn empty | ✅     |
| APP-PAGES-KPI-GRID-REGRESSION | User can complete full KPI grid workflow                                      | ✅     |

### `-015` is a boot refusal, and it stays outside the regression

`APP-PAGES-KPI-015` asserts that a `sparkline` on a system binding is refused at BOOT — it starts a server of its own and expects the start to reject. The grid regression boots once and drives every step against that one server, so a criterion whose subject is a failed boot cannot be a step inside it.

The spec analyser therefore reports it as missing from the regression, and the report is correct rather than actionable. `-013` and `-014` sit in the same position for the same reason.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#kpi` → all sub-schemas
- **Layout**: Uses existing `ResponsiveSchema` from `src/domain/models/app/pages/components/responsive.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-003: KPI on Public Pages (Anonymous Visitors)

**As a** developer placing a KPI card on a PUBLIC page (`access: 'all'`),
**I want to** have the KPI **label** server-rendered and the value region
degrade gracefully for anonymous visitors,
**so that** a public landing/cockpit page never shows a broken error region
where a labelled metric should be.

### Context

The label is part of the server-rendered card, not only of the island's hydration props. When the
figure cannot be read for a visitor, the card keeps its label and shows a neutral value, never an
error string.

The contract is pinned to label-SSR + graceful degradation, NOT to making the anonymous fetch
succeed.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                | Status |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-011                         | KPI `label` is server-rendered as visible text in the SSR HTML (not only inside `data-island-props`)     | ✅     |
| APP-PAGES-KPI-012                         | Anonymous visitor on a public page sees the label and a graceful value; no `KpiError` region replaces it | ✅     |
| APP-PAGES-KPI-PUBLIC-ANONYMOUS-REGRESSION | User can complete the full public/anonymous KPI workflow                                                 | ✅     |

### Implementation References

- **SSR skeleton**: `src/presentation/render/registry/island-data-components.tsx#kpi` — render `label` as visible text in the skeleton
- **Island states**: `src/presentation/islands/kpi/kpi-skeleton.tsx#KpiFailureLabel` (with the shared `ViewError` in `src/presentation/islands/parts/view-states.tsx`) — preserves the label / falls back to a neutral value instead of replacing the card
- **Island fetch**: `src/presentation/islands/kpi/use-kpi-records.ts` — an anonymous 401 degrades to a neutral KPI value, not a hard error
- **E2E Specs**: `specs/pages/data-components/data-kpi/kpi-on-public-pages-anonymous-visitors.spec.ts`

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE: System read-endpoint value-path data source

**As a** developer,
**I want to** bind a `kpi` to a single pre-computed scalar from a named read endpoint (any `/api/admin/*` or system read route) instead of aggregating a declared database table,
**so that** I can surface an operational headline metric — a cross-domain roll-up, a runs count, a healthy/total ratio — over an existing system endpoint without first modelling it as a `tables` entry and aggregating it.

### Overview

The `kpi` `dataSource` is **discriminated**: it is either the DB-table binding (`{ table, view?, filter? }`, cross-validated against `app.tables`, rolled up by `kpiAggregate` in one server-side aggregate read) **or** a `system` read-endpoint binding (`{ system: { endpoint, valuePath | valueTemplate, query? } }`). The two forms are mutually exclusive, and the system source reads **ONE scalar** (a KPI is a single headline number) rather than a rows array.

When `dataSource.system` is present:

1. The KPI **fetches `system.endpoint`** (merging `system.query` static params into the request) instead of aggregating `/api/tables/:t/records`. It reads the scalar at `valuePath` (or interpolates `valueTemplate`), formats it via `kpiFormat`, and renders the `KpiCard` (label over value). `dataSource.table` is **not required** and the `app.tables` cross-validation is **skipped** for a system source.
2. `kpiFormat.type: 'bytes'` formats a byte-count scalar into **compact human units** (e.g. `1536` → `1.5 KB` / the storage-byte convention). The five `kpiFormat` types are `number | currency | percentage | compact | bytes`.
3. `valueTemplate` interpolates `{dotted.path}` tokens from the **same fetched envelope** into a composite value (e.g. `'{connections.healthy}/{connections.total}'` → `"4/5"`). `valuePath` and `valueTemplate` are mutually exclusive within a system source.
4. The KPI **degrades calmly** on a fetch failure or a missing path: the label renders with a neutral value (the em-dash placeholder), **not** a raw error region — as on the DB-table path (`US-PAGES-DATA-COMPONENTS-DATA-KPI-003`).
5. The normal `{ table }` + `kpiAggregate` DB-table binding is **completely unchanged** (it still takes its figure from the table's server-side aggregate read).

This is a **reusable platform capability**: any Sovrium app config — not just the native admin dashboard — can bind a `kpi` to a system read endpoint. It mirrors the `table` `dataSource.system` binding (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`), but the KPI value-shape differs: a `table` normalizes a rows envelope, whereas a `kpi` reads a single pre-computed scalar (or a two-path composite).

### Configuration

```yaml
pages:
  - id: '1' # Page IDs are strings, not numeric literals
    name: dashboard
    path: /dashboard
    components:
      # value-path: read a single pre-computed scalar from the endpoint envelope
      - type: kpi
        label: Records
        dataSource:
          system:
            endpoint: /api/admin/overview # required — the read endpoint path
            valuePath: records.total # dotted path to a scalar in the JSON envelope
            query: # optional STATIC query params merged into the request
              period: 24h
        kpiFormat:
          type: number # number | currency | percentage | compact | bytes
        icon: database

      # bytes format: a byte count rendered into compact human units
      - type: kpi
        label: Storage
        dataSource:
          system:
            endpoint: /api/admin/overview
            valuePath: storage.totalBytes
        kpiFormat:
          type: bytes # formats e.g. 1536 → "1.5 KB"
        icon: hard-drive

      # valueTemplate: interpolate {dotted.path} tokens from the SAME envelope
      - type: kpi
        label: Connections
        dataSource:
          system:
            endpoint: /api/admin/overview
            valueTemplate: '{connections.healthy}/{connections.total}'
        kpiFormat:
          type: number
        icon: plug
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                           | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-SYSTEM-001          | A system-source KPI (no `dataSource.table`) boots successfully: `app.tables` cross-validation is skipped for a system source                                                                                                        | ✅     |
| APP-PAGES-KPI-SYSTEM-002          | With `dataSource.system`, the KPI fetches `system.endpoint` and reads the scalar at `valuePath`, never aggregating `/api/tables/:t/records`                                                                                         | ✅     |
| APP-PAGES-KPI-SYSTEM-003          | `dataSource.system.query` static params are merged into the endpoint request                                                                                                                                                        | ✅     |
| APP-PAGES-KPI-SYSTEM-004          | `kpiFormat.type: 'bytes'` formats a system byte-count scalar into compact human units                                                                                                                                               | ✅     |
| APP-PAGES-KPI-SYSTEM-005          | `valueTemplate` interpolates `{dotted.path}` tokens from the fetched envelope into a composite value                                                                                                                                | ✅     |
| APP-PAGES-KPI-SYSTEM-006          | A missing `valuePath` degrades calmly: the label renders with a neutral value, not a raw error region                                                                                                                               | ✅     |
| APP-PAGES-KPI-SYSTEM-007          | An anonymous visitor on a public system-source KPI degrades to label + neutral value (no error region), same contract as the table path                                                                                             | ✅     |
| APP-PAGES-KPI-SYSTEM-008          | The existing `dataSource.table` + `kpiAggregate` binding still reads its figure from one server-side aggregate read (discriminated-union regression)                                                                                | ✅     |
| APP-PAGES-KPI-SYSTEM-REGRESSION   | A system-source KPI validates, fetches its endpoint, reads valuePath + bytes + valueTemplate, degrades calmly on a missing path, and leaves the DB binding intact                                                                   | ✅     |
| APP-PAGES-KPI-SYSTEM-009          | Several KPI tiles on one page reading the same system endpoint cost exactly one read of it, and every tile still renders its own value from that one answer                                                                         | ✅     |
| APP-PAGES-KPI-SYSTEM-REGRESSION-2 | Four tiles over one endpoint share a single read and each shows its own figure                                                                                                                                                      | ⏳     |
| APP-PAGES-KPI-SYSTEM-010          | With `refreshMode: poll`, a system-source tile re-reads its endpoint every `pollIntervalMs` and shows a figure that changed after the page loaded, with no reload, while four tiles on one endpoint still cost one request per read | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                | Spec file                                                                                  |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| APP-PAGES-KPI-SYSTEM-001 .. -011 + -SYSTEM-REGRESSION + -SYSTEM-REGRESSION-2 | `specs/pages/data-components/data-kpi/system-read-endpoint-value-path-data-source.spec.ts` |

### A tile that keeps itself current (`-010`, `-011`)

A KPI fed by a system read takes the same `pollIntervalMs`, with the same bounds, as every other system read:

```yaml
- type: kpi
  label: Failures (24h)
  dataSource:
    system:
      endpoint: /api/admin/automations/overview
      valuePath: totals.failures_24h
      pollIntervalMs: 15000
  kpiFormat:
    type: number
```

The endpoint is read again every interval, from 1,000 to 300,000 ms; without the key it is read once, since an endpoint has no change feed. Tiles reading one endpoint with the same static `query` share one request per read (`-009`), one per interval. A poll that fails keeps the last figure on screen; a tile that never read still degrades calmly (`-006`).

### Implementation References

- **KPI dataSource union**: `kpi` has its OWN discriminated dataSource union, as `table` does with `DataTableDataSourceSchema` (`src/domain/models/app/pages/components/component-types/data/table/schema.ts`): the `{ table, view?, filter? }` form OR the `{ system: { endpoint, valuePath | valueTemplate, query? } }` form.
- **`KPISystemSourceSchema` shape**: `endpoint` (required, non-empty string), `valuePath` (optional dotted-path string), `valueTemplate` (optional `{dotted.path}`-token string), `query` (optional `Record<string, string|number|boolean>` static params). `valuePath` and `valueTemplate` are mutually exclusive (one is required).
- **`bytes` format type**: `KPIFormatTypeSchema` in `src/domain/models/app/pages/components/component-types/data/kpi/format.ts`. The renderer produces a compact, unit-suffixed human string. Reference convention: `formatBytes` in `src/domain/models/app/tables/display-formatter-service.ts`.
- **Cross-validation skip**: a system source skips the `app.tables` table/field cross-check, mirroring `validateDataTableColumns` in the table schema.
- **Island fetch**: alongside `src/presentation/islands/kpi/use-kpi-records.ts` (table path), the system path fetches `system.endpoint` (+ `system.query`), reads the scalar at `valuePath` (or interpolates `valueTemplate`), formats via `kpiFormat`, and on a failed fetch / missing path returns the neutral placeholder, as the table path does (`kpi-skeleton.tsx#KpiFailureLabel`).
- **One read per endpoint, per page (`-009`)**: the system-value hook keys its query on the endpoint and static `query` only, so tiles sharing an endpoint share one fetch and one cache entry. The page holds ONE query cache shared by every island it mounts (`src/presentation/islands/runtime/query-client.ts`, `src/presentation/islands/island-client.tsx`), cleared when the operator console swaps its content in place. Sharing the cache makes every query key a promise about the request behind it: a key that leaves out one of the request's inputs becomes a wrong answer on screen rather than a wasted fetch.
- **Proof endpoint**: the system source is exercised against `GET /api/admin/overview` (`src/domain/models/api/admin/overview/overview.ts`, envelope `{ records:{total}, users:{total}, storage:{totalBytes}, connections:{total,healthy}, runs:{recent,successRate}, submissions:{total} }`).

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET: Data dense page read budget

**As a** developer building a dashboard of KPIs and charts over my tables,
**I want to** have every widget draw its figure from one aggregate read, with identical questions asked once,
**so that** a manager can move between data-dense pages without exhausting the 100 table reads a minute each signed-in user is allowed, and every figure is true at any table size.

### Context

A signed-in caller may make 100 `GET /api/tables/*` requests a minute, and a dashboard holds many
widgets over the same tables. A figure computed over a page of records is wrong past that page: a
sum or a grouping must cover the whole table.

So the figure comes from `GET /api/tables/:tableId/aggregate` ([filtering-sorting.md —
US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ](../../records-api/filtering-sorting.md)). A page
spends at most one table read per widget on first load, and widgets that ask the same question of
the same table share one request. Widgets over the same table and filter MAY share one aggregate
read naming several figures — the bound is a ceiling, not a target (DEC-265).

A page's other readers — a grid's `user-preferences` and `user-views`, sidebar count badges, the
background refresh on return — are outside this story: they are not KPIs or charts.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                            | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-022                    | A dashboard of 12 table-bound KPIs and charts costs at most 12 table reads on first load, and every one of them is an aggregate read, never a records list           | ✅     |
| APP-PAGES-KPI-023                    | Every KPI and chart shows its figure over the whole table, including a count, a total, a category or a month that only records past the 100th carry                  | ✅     |
| APP-PAGES-KPI-024                    | Two widgets asking the same question of the same table share one request: no read on the page repeats another                                                        | ✅     |
| APP-PAGES-KPI-047                    | A dashboard of 12 KPIs and charts all in view sends no single table read on first load: its figures come in at most 2 batched requests, and stay exact               | ✅     |
| APP-PAGES-KPI-049                    | On first load a dashboard reads again none of the figures its server drew: its only table reads are its charts', and every KPI shows its figure over the whole table | ✅     |
| APP-PAGES-KPI-050                    | A dashboard of 12 KPIs and charts all in view sends no data request at all once it has arrived: every figure and chart starts from the answers in the page           | ✅     |
| APP-PAGES-KPI-READ-BUDGET-REGRESSION | A sales dashboard draws true figures from at most one aggregate read per distinct question                                                                           | ✅     |

### Implementation References

- **E2E Specs**: `specs/pages/data-components/data-kpi/data-dense-page-read-budget.spec.ts`
- **KPI read**: `src/presentation/islands/kpi/use-kpi-records.ts` and `src/presentation/islands/kpi/kpi-compute.ts` — an aggregate read
- **Chart read**: `src/presentation/islands/chart/use-chart-records.ts` — an aggregate read grouped by `chartAggregate.groupBy` (and `interval`). Category order, colours and labels stay client-side
- **Sharing**: the page holds one query cache for every island (`src/presentation/islands/runtime/query-client.ts`); an aggregate read's cache key is its request — table, filter, aggregate, groupBy, interval — and nothing else, so two islands asking the same question share one answer
- **The budget**: `GET:/api/tables/*` at 100 per window, `src/presentation/api/auth/auth-route-utils.ts` (`getTablesRateLimitConfigs`), applied per signed-in user by `src/presentation/api/middleware/request-guards.ts` (`applyTablesRateLimitMiddleware`)
- **Wire contract**: `aggregateRecordsQuerySchema` (`src/domain/models/api/tables/params.ts`), `aggregateRecordsResponseSchema` (`src/domain/models/api/tables/tables.ts`)
- **Batched (`-047`)**: the widgets' aggregate reads travel in `POST /api/reads` ([batched-reads.md](../data-loading/batched-reads.md)), and `-047` holds their count, where `-022` and `-024` count `GET /api/tables/*`. The bound is 2, not 1: the KPI and chart widgets load as two separate scripts, and the page sends a batch per moment widgets start rather than wait on the slower script (DEC-1650)
- **No second read of a drawn figure (`-049`)**: the server draws each table-bound KPI's figure in the first response; the KPI takes it as its query's data, stamped with the time the server read it, so it is not read again for the next 60 seconds. Focus and live refresh then apply (DEC-1651)
- **No read after load (`-050`)**: the page data plan carries every widget's answer in the page's data block, charts included, so a dashboard sends no table read and no batch once it has arrived ([page-data-plan.md](../data-loading/page-data-plan.md), DEC-1670)
- Decision: DEC-265

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-RATIO: Ratio aggregate

**As a** developer building a sales or support dashboard,
**I want to** show a rate — replies over conversations, meetings over calls — as one KPI,
**so that** the dashboard reads the conversion figure next to the raw counts instead of a weekly email computing it.

### Context

One aggregate over one data source gives a figure, and `kpiFormat: percentage` formats a figure: neither gives a rate. `kpiAggregate.function: ratio` does.

`ratio` belongs to the KPI alone. The five functions a chart axis and a table footer share (count, sum, avg, min, max) stay as they are: a ratio is two counts and a quotient, which no axis or summary cell can hold.

### Configuration

```yaml
type: kpi
label: LinkedIn reply rate
dataSource:
  table: conversations
  filter:
    - { field: channel, operator: eq, value: linkedin }
kpiAggregate:
  function: ratio
  numerator:
    filter:
      - { field: status, operator: eq, value: replied }
  denominator:
    filter:
      - { field: status, operator: isNotEmpty }
kpiFormat:
  type: percentage
```

Both sides count records of the KPI's own data source: each side's `filter` is added to `dataSource.filter`. The figure is `numerator ÷ denominator × 100`, so `kpiFormat: percentage` prints it as is.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                          | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-025                | A ratio KPI shows the share of its records matching the numerator among those matching the denominator, as a percentage with its two counts under it, from one aggregate read the page carries                                     | ✅     |
| APP-PAGES-KPI-026                | A ratio over an empty denominator shows no figure and its `0 / 0` caption, never a computed 0 %, NaN or Infinity                                                                                                                   | ✅     |
| APP-PAGES-KPI-027                | `sovrium validate` refuses a ratio that does not name both its numerator and its denominator                                                                                                                                       | ✅     |
| APP-PAGES-KPI-RATIO-REGRESSION   | A prospecting desk reads its reply rate, and an unused channel shows no rate rather than a false one                                                                                                                               | ✅     |
| APP-PAGES-KPI-031                | A `percentage` KPI prints its figure to the `minimumFractionDigits` / `maximumFractionDigits` its format's `options` declare, as a `number` KPI does — two checks passed out of three reads `66.7%` at one digit and `67%` at none | ✅     |
| APP-PAGES-KPI-RATIO-REGRESSION-2 | An uptime tile reads to the precision its author chose (split regression)                                                                                                                                                          | ✅     |
| APP-PAGES-KPI-037                | On a French page a `percentage` KPI writes its figure in French — a decimal comma and the space before `%` (`66,7 %`) — at the precision its format declares, never the English `66.7%`                                            | ✅     |
| APP-PAGES-KPI-038                | A ratio KPI with `kpiAggregate.caption` writes that sentence in its footer, `{numerator}` and `{denominator}` replaced by the two counts; one without a caption keeps the bare `3 / 8`                                             | ✅     |
| APP-PAGES-KPI-039                | A ratio KPI with `caption: false` draws no footer, and stands as tall as a count KPI beside it                                                                                                                                     | ✅     |
| APP-PAGES-KPI-040                | A caption written as a `$t:` key is read in the page language, its placeholders replaced by the counts                                                                                                                             | ✅     |
| APP-PAGES-KPI-041                | A ratio KPI bound to a view counts both sides over every row of the view, not a page of its records, and its caption words those counts                                                                                            | ✅     |
| APP-PAGES-KPI-042                | A ratio KPI bound to a view with no rows shows the neutral dash over its `0 / 0` footer, as a table-bound ratio does                                                                                                               | ✅     |

### The precision of a percentage (`-031`, DEC-466)

`kpiFormat.options` carries `minimumFractionDigits` and `maximumFractionDigits`. The `percentage` format applies them as the `number` format does, and writes the figure in the page language. Pointer: `formatPercentage` in `src/presentation/islands/kpi/kpi-compute.ts`.

### A percentage in the page language (`-037`)

Numbers follow the page language. The `percentage` format writes the page language's percent: `66,7 %` on a French page, with the decimal comma and the narrow no-break space French puts before the sign, and `66.7%` on an English one. A tile declaring no precision keeps the three-digit default. The spec reads the expected strings from the browser's own `Intl`.

### What the footer says about the counts (`-038` to `-040`)

`kpiAggregate.caption` words the footer: a sentence in which `{numerator}` and `{denominator}` are replaced by the two counts, for instance `{numerator} replied out of {denominator} contacted`; a `$t:` key is resolved in the page language first. `caption: false` draws no footer at all, so the card stands as tall as a count card beside it. Without the key the footer reads `3 / 8`, and over an empty denominator the placeholders read `0`. A caption is refused on any function other than `ratio`, and an empty caption is refused (`false` is the way to draw none).

### A ratio bound to a view (`-041`, `-042`)

The two counts come from the view's own read, which answers summary totals over every row the view admits: it takes `numerator` and `denominator` as the table's aggregate read does and answers `ratio`. So the figure covers the whole view, past its first page; the view's admission, its filters, its field list and the table's row rules apply to both sides; and the caption words the counts exactly as on a table-bound card. A view with no rows shows the neutral dash over `0 / 0`, as a table-bound ratio does.

### Implementation References

- **E2E Specs**: `specs/pages/data-components/data-kpi/ratio-aggregate.spec.ts`
- **Schema**: `src/domain/models/app/pages/components/component-types/data/kpi/aggregate.ts` (`KPIAggregateSchema`) — `function` accepts `ratio`; `numerator` and `denominator` (`{ filter }`, at least one condition each) are required with it and refused without it; a ratio takes no `field`
- **Wire contract**: `aggregateRecordsQuerySchema` carries `numerator` and `denominator` (filter expressions in the list endpoint's grammar, added to `filter`); `aggregateRecordsResponseSchema` carries `ratio: { numerator, denominator, percent }`, `percent` `null` over an empty denominator (`src/domain/models/api/tables/aggregate.ts`). The route answers `400` when only one side is sent
- **Route**: `src/presentation/api/tables/aggregate-handlers.ts` — both counts in ONE request, each side permission-checked like `filter`
- **Island**: `src/presentation/islands/kpi/use-kpi-aggregate.ts` sends both sides and reads `ratio`; `src/presentation/render/props/resolve-chart-field-context.ts` (`resolveKpiAggregateRead`) treats a ratio as aggregate-readable; `src/presentation/islands/kpi/kpi-card.tsx` draws the caption under `data-role="kpi-caption"` and the neutral dash (`KPI_NEUTRAL_VALUE`) when `percent` is `null`
- Decision: DEC-318

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-LIVE-REFRESH: Live refresh

**As a** developer building a support or sales dashboard,
**I want to** have a KPI follow its table,
**so that** an open-ticket count or a pipeline total changes as the records do, without a reload.

### Context

A KPI bound to a table follows it for every signed-in reader, with no key: it asks its figure again when the table changes.

### Configuration

```yaml
type: kpi
label: Open tickets
dataSource:
  table: tickets
  filter:
    - { field: status, operator: eq, value: open }
kpiAggregate: { function: count }
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                           | Status |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-KPI-LIVE-REFRESH-001        | A realtime KPI subscribes to its table and updates its figure when a record enters or leaves its filter elsewhere, without a reload | ✅     |
| APP-KPI-LIVE-REFRESH-REGRESSION | A support desk watches its open-ticket count follow the queue, live or on its polling interval                                      | ✅     |

### Implementation References

- **E2E Specs**: `specs/pages/data-components/data-kpi/live-refresh.spec.ts`
- **Island**: `src/presentation/islands/kpi/use-kpi-aggregate.ts` and `use-kpi-records.ts` — the page's one connection, through the hooks the grid uses (see [data-list/live-refresh.md](data-list/live-refresh.md)). A change re-asks the same aggregate read: the read budget of a dashboard (`US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET`) is spent once per change, not once per card, because cards asking the same question share one request
- **Sharing**: one connection per page — see [live-refresh-scope.md](data-binding/live-refresh-scope.md)
- Decision: DEC-317

---

## Coverage Summary

| User Story                                      | Title                                  | Spec Count | Status |
| ----------------------------------------------- | -------------------------------------- | ---------- | ------ |
| US-PAGES-KPI-001                                | KPI Card                               | 24         | ✅     |
| US-PAGES-KPI-002                                | KPI Grid Layout                        | 5          | ✅     |
| US-PAGES-KPI-003                                | KPI on Public Pages (Anonymous)        | 2          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-KPI-SYSTEM-SOURCE | System read-endpoint value-path source | 10         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-KPI-READ-BUDGET   | Data dense page read budget            | 6          | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-KPI-RATIO         | Ratio aggregate                        | 10         | ✅     |
| US-PAGES-DATA-COMPONENTS-DATA-KPI-LIVE-REFRESH  | Live refresh                           | 2          | ✅     |
| **Total**                                       |                                        | **59**     |        |

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-SIZE-TONE: KPI size and tone

**As a** developer,
**I want to** size a KPI's value per breakpoint and give it a fixed semantic colour,
**so that** a row of figures fits a phone and a warning count reads as one.

### Overview

`size` takes `sm`, `md` or `lg` per breakpoint; `tone` gives the value a fixed colour, and a matching threshold wins over it.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                 | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-KPI-SIZE-TONE-001        | A per-breakpoint size draws the value smaller on a phone and at full size from `md` up                                    | ✅     |
| APP-KPI-SIZE-TONE-002        | A tone paints the value in that colour, an untoned KPI keeps its default ink, and a matching threshold wins over the tone | ✅     |
| APP-KPI-SIZE-TONE-REGRESSION | An event desk sizes its figures per screen and tones its waitlist count                                                   | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kpi/fields.ts` (`size`, `tone`)
- **Island**: `src/presentation/islands/kpi/`

### E2E spec ID → file mapping

| Spec ID range                        | Spec file                                                        |
| ------------------------------------ | ---------------------------------------------------------------- |
| APP-KPI-SIZE-TONE-001 .. -REGRESSION | `specs/pages/data-components/data-kpi/kpi-size-and-tone.spec.ts` |

---

## US-PAGES-DATA-COMPONENTS-DATA-KPI-PERCENTILE: Percentile and hourly sparkline

**As a** developer building an operations dashboard,
**I want to** show the 95th percentile of a duration as a KPI, with a sparkline per hour,
**so that** a monitoring page leads with the slow tail of its requests and how it moved through the day.

### Overview

`kpiAggregate.function` takes `p50`, `p75`, `p90`, `p95` and `p99` (`US-RECORDS-API-AGGREGATE-PERCENTILES`): the figure is read from the aggregate read, interpolated between the two nearest values, like every other KPI over a number field. Over no values it is `null`, and the card shows the neutral dash rather than a `0` that would read as "instant". `sparkline.interval` takes `hour` and `minute`, bucketed by UTC hour or minute; `days` sets how far back the line reaches, so `interval: hour, days: 1` is the last 24 hours.

### Configuration

```yaml
type: kpi
label: p95 latency
dataSource:
  table: transactions
kpiAggregate:
  function: p95
  field: duration_ms
kpiFormat:
  type: number
sparkline:
  field: duration_ms
  groupBy: received_at
  interval: hour
  days: 1
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                   | Status |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-KPI-028                   | A p95 KPI shows the interpolated 95th percentile of the field over its data source, from one aggregate read | ✅     |
| APP-PAGES-KPI-029                   | A percentile KPI over records with no value shows the neutral dash, never a computed 0                      | ✅     |
| APP-PAGES-KPI-030                   | An hourly sparkline draws one vertex per UTC hour holding records                                           | ✅     |
| APP-PAGES-KPI-PERCENTILE-REGRESSION | An operator reads the p95 latency of the day and how it moved hour by hour                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/data/kpi/aggregate.ts` (`KPIAggregateFunctionSchema`, the five percentiles), `src/domain/models/app/pages/components/component-types/data/kpi/sparkline.ts` (`SparklineDateIntervalSchema`, `hour` and `minute`)
- **Island**: `src/presentation/islands/kpi/use-kpi-aggregate.ts` (the figure is `aggregations.p95`; `null` draws `KPI_NEUTRAL_VALUE`), `src/presentation/islands/kpi/kpi-compute.ts` (`computeSparklineSeries` buckets by the declared interval)
- **Decision**: DEC-463

### E2E spec ID → file mapping

| Spec ID                                | Spec file                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| APP-PAGES-KPI-028 .. -030, -REGRESSION | `specs/pages/data-components/data-kpi/percentile-and-hourly-sparkline.spec.ts` |
