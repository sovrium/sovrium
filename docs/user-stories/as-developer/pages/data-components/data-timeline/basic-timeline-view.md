# Data Timeline / Gantt View

> **Feature Area**: Pages - Timeline / Gantt Component
> **Schema**: `src/domain/models/app/pages/components/index.ts#timeline`
> **E2E Specs**: `specs/pages/data-components/data-timeline/`

---

## Overview

Sovrium pages can include timeline/Gantt components that bind to table data and display records as horizontal bars on a time axis. Each record is positioned based on a start date field, with optional end date for duration bars. Records without an end date render as point markers. The timeline supports grouping into swimlanes, a default zoom level (day/week/month/quarter/year), resize-to-change-duration, dependency arrows between tasks, and a today marker. The timeline is a page section component (`type: 'timeline'` carrying a `dataSource`) that composes existing schemas (DataSource, Action) with timeline-specific configuration for date mapping, grouping, zoom, dependencies, and interaction.

> **The type is `timeline`.** Its `dataSource` decides the shape. With a binding it is the record-bound Gantt this story describes; without one it is a structural rail of authored children (published as `timeline` under Display Components). `children` and `dataSource` are **mutually exclusive** and a timeline declaring both is refused outright (`CLI-VALIDATE-032`). The markers differ: `data-island` is `timeline`, while `data-component` / `data-component-type` are `data-timeline`, because they name the rendered surface rather than the config type.

**Competitive context**: Airtable's Timeline view, Monday.com's Gantt chart, and TeamGantt all display records as horizontal bars on a time axis with drag-to-reschedule. Sovrium's approach is configuration-driven: start/end date fields, grouping, dependencies, and zoom are all expressed in YAML/JSON config, requiring no custom code. Unlike SaaS-dependent solutions, everything runs self-hosted.

---

## US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW: Basic Timeline View

**As a** developer,
**I want to** add a timeline/Gantt component to a page that displays records as horizontal bars on a time axis,
**so that** users can visualize project schedules, date ranges, and durations.

### Configuration

```yaml
pages:
  - id: project-timeline
    name: project-timeline
    path: /projects/timeline
    components:
      - type: timeline
        dataSource:
          table: projects
          filter:
            - field: status
              operator: neq
              value: cancelled
        props:
          startField: startDate
          endField: endDate
          labelField: name
          groupBy: team
          colorField: status
          defaultZoom: month
          showToday: true
          showDependencies: true
          dependencyField: dependsOn
```

### Today rule, dependencies and resize

`showToday` (defaulting to **true**), `resizable`, `showDependencies` and `dependencyField` are
authored in the **open `props` record**, like every other timeline mapping, and lifted by an
allowlist — `type-specific-props-builder.ts` → `extractTimelineProps`.

`today` and `dependencies` are pure READS: every value they need is in the records the island
fetches. **Resize is a write**: a handle commits a new date through the records API, with an
optimistic update, a rollback and a permission gate.

**Resize** (DEC-301):

- **Snap.** A released handle commits a whole number of days — the nearest day boundary to where it
  was dropped — and the bar repaints at that day, so what the reader sees on release is what was
  saved. A `datetime` field keeps its time of day and moves by whole days too.
- **Clamp.** An end handle never crosses its bar's start, nor a start handle its end; the shortest
  bar is one day.
- **Permission.** Handles are drawn only for a reader the table lets update **and** whose role may
  write the dragged date field. Everyone else reads the same bars with no handle (`-016`), and a
  system-source timeline never has one (`APP-PAGES-TIMELINE-SYSTEM-006`).
- **Write.** The drop sends one update to the records API, so it takes the same permission, field
  write rules, automations and webhooks as any other edit; a refused write puts the bar back.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                         | Status |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TIMELINE-001                     | `type: 'timeline'` with `dataSource`, `startField`, `endField` renders records as horizontal bars on a time axis                                                                  | ✅     |
| APP-PAGES-TIMELINE-002                     | A record with only `startField` (no end date) renders as a point/diamond marker instead of a bar                                                                                  | ✅     |
| APP-PAGES-TIMELINE-003                     | `labelField` renders the specified record field value as a label on each bar/point                                                                                                | ✅     |
| APP-PAGES-TIMELINE-004                     | `groupBy` organizes records into swimlanes by the specified field, with lane headers showing the group value                                                                      | ✅     |
| APP-PAGES-TIMELINE-005                     | `colorField` colors bars based on the field value, using the field's color configuration                                                                                          | ✅     |
| APP-PAGES-TIMELINE-006                     | A today marker is drawn on the axis by default, and `showToday: false` removes it                                                                                                 | ✅     |
| APP-PAGES-TIMELINE-007                     | `showDependencies` draws a connector from each record to the predecessor `dependencyField` names                                                                                  | ✅     |
| APP-PAGES-TIMELINE-008                     | A writer drags a bar's end handle and the new end snaps to the nearest whole day and is saved                                                                                     | ✅     |
| APP-PAGES-TIMELINE-009                     | The timeline scales its time axis to the declared default zoom                                                                                                                    | ✅     |
| APP-PAGES-TIMELINE-010                     | The time axis labels name their months in the page's language                                                                                                                     | ✅     |
| APP-PAGES-TIMELINE-011                     | The Today tag never covers the label of a bar that starts today                                                                                                                   | ✅     |
| APP-PAGES-TIMELINE-012                     | The Today tag sits in the time axis row, centred on the today rule                                                                                                                | ✅     |
| APP-PAGES-TIMELINE-BASIC-REGRESSION        | User can complete full basic timeline view workflow                                                                                                                               | ✅     |
| APP-PAGES-TIMELINE-TODAY-REGRESSION        | A reader finds today on a plan without the tag hiding a task                                                                                                                      | [ ]    |
| APP-PAGES-TIMELINE-013                     | A timeline grouped by a relationship with a `displayField` names each lane by the related row, not by its id                                                                      | ✅     |
| APP-PAGES-TIMELINE-GROUPBY-REGRESSION      | A reader finds each project lane of a plan by its name                                                                                                                            | [ ]    |
| APP-PAGES-TIMELINE-014                     | A timeline over a table the visitor may not read renders nothing of that table: no island, and no field of the table named in the page                                            | ✅     |
| APP-PAGES-TIMELINE-015                     | A timeline over a readable table carries neither the name nor the options of a field its reader may not read                                                                      | ✅     |
| APP-PAGES-TIMELINE-016                     | A reader the table does not let update sees no resize handle and cannot change the dates                                                                                          | ✅     |
| APP-PAGES-TIMELINE-HIDDEN-FIELD-REGRESSION | A member reads a deal timeline that names no field she may not read                                                                                                               | [ ]    |
| APP-PAGES-TIMELINE-PERMISSION-REGRESSION   | A timeline shows nothing of a table its visitor may not read                                                                                                                      | [ ]    |
| APP-PAGES-TIMELINE-017                     | Name the timeline's parts as shadcn/ui's anatomy does (the timeline, each row, each bar, the time axis, the today rule and each resize handle), beside the names they already had | ✅     |
| APP-PAGES-TIMELINE-018                     | Draw a bar with no colour field in the primary colour with its label in the primary foreground, and keep every bar's label readable against its bar                               | ✅     |
| APP-PAGES-TIMELINE-019                     | Draw the today rule in the primary colour with its tag as a badge that covers no axis date, and the axis dates in the muted foreground                                            | ✅     |
| APP-PAGES-TIMELINE-020                     | A timeline over a table with date dependencies draws one connector per predecessor link, with no dependencyField                                                                  | ✅     |
| APP-PAGES-TIMELINE-021                     | A predecessor the reader may not read draws no connector and shows no label or date in her page or her records answers, while the link keeps its key on the record that names it  | ✅     |
| APP-PAGES-TIMELINE-022                     | With milestones, a one-day record or an end-only record is drawn as a diamond on its end date; without the key nothing changes                                                    | ✅     |
| APP-PAGES-TIMELINE-023                     | The critical path marks the chain from the record ending last back through each predecessor ending latest, over the records the reader sees                                       | ✅     |
| APP-PAGES-TIMELINE-024                     | A summary draws one value per period of the zoom for each lane and for the whole timeline, a period no record overlaps left empty                                                 | ✅     |
| APP-PAGES-TIMELINE-025                     | A utilization summary gives each lane the share of its capacity taken in each period, marked over, high, ok or unavailable                                                        | ✅     |
| APP-PAGES-TIMELINE-026                     | A summary reading a field the reader may not read is not drawn for her and her page does not name the field, while a count summary is                                             | ✅     |
| APP-PAGES-TIMELINE-027                     | A summary missing its field or reading a non-number, a utilization without capacity or lanes, and a critical path without dependencies are refused, naming the page               | ✅     |
| APP-PAGES-TIMELINE-028                     | Within the engine's bound, a timeline holding more records than one page draws every lane and item the database counts, with no line; a lane header shows its label, no count     | ✅     |
| APP-PAGES-TIMELINE-029                     | Past the bound, a timeline draws every lane, items by start date, and "Showing N of M items" with M the database's count; a lane wholly past it keeps its label, no bar           | ✅     |
| APP-PAGES-TIMELINE-030                     | A reader who may not read the field a timeline lanes by sees every item in no lane, and nothing on her page names a value of that field                                           | ✅     |
| APP-PAGES-TIMELINE-031                     | A timeline reads, counts and lanes only the records that have a start date: one with no start date never makes the line report an item missing                                    | ✅     |
| APP-PAGES-TIMELINE-032                     | A lane field with open values draws the engine's first lanes in list order, case ignored, and past the lane bound "Showing N of M lanes"                                          | ⏳     |
| APP-PAGES-TIMELINE-033                     | A lane over a relationship whose items all fall past the bound is titled with the linked record's label, never its stored key                                                     | ✅     |

#### Unit contracts and notes

- **Every lane and every item, no count (`-028`, DEC-1761).** The lanes come from every record the reader may read, never from one page of them. A lane shows its label only: a count beside it would repeat what the bars already show, and the reader's need is that nothing is cut.
- **A bound and a line (`-028`, `-029`, DEC-1761).** The timeline reads its items in start-date order up to a bound the engine sets, never the whole table. Within the bound every item is drawn and no line shows (`-028`). Past it, the timeline shows "Showing 500 of 2,400 items", the total counted by the database under the reader's rules, and draws exactly as many bars as the line says (`-029`); every lane the database groups is drawn, and a lane whose items all fall past the bound keeps its label, with no bar and no count. "Narrow the filter to see the rest." follows the line only on a page that offers a search or a filter on the timeline's channel. No criterion names the bound's value: it is the engine's constant.
- **A lane field the reader may not read (`-030`, DEC-1761).** Her timeline is drawn unlaned: every item, no lane, and no lane title, since each title and the number of lanes would tell her a value she may not read. A field a mask rule covers cannot be laned by at all: the configuration refuses to start (`API-SECURITY-DATA-LOSS-PREVENTION-022`).
- **Only what can be drawn is counted (`-031`, DEC-1761).** A record with no start date has no place on the axis. The read, its total and its lanes cover the records with a start date, so "Showing N of M items" never counts an item no window could draw.
- **Lanes are bounded like a board's columns (`-032`, DEC-1761).** A lane field with open values draws the engine's first lanes in the order a list sorts the field (capitals ignored) and, past the lane bound, "Showing 50 of 312 lanes", M being the database's count of distinct values. A field with declared options draws every option.
- **An empty lane keeps its title (`-033`, DEC-1761).** A lane the server counts but whose items all fall past the item bound is titled as it would be holding items: over a relationship or a user field, the label, never the stored key.
- **A new filter or a write cancels the read in progress (unit contract, `-029`).** When the timeline's filter changes, or a write announces a change to its table, while its read is still running, that read is abandoned and its answer is never drawn: the timeline draws only the answer to its latest question. A browser spec cannot observe this without a clock, so the hook's unit test holds it: with the first read held open and a second started, the first read's signal is aborted and the hook's data is the second answer.
- **A hidden predecessor's key (`-021`).** The key of a link to a single record stays on the record that names it in every records answer, as the relational manual states for every link; its label, its dates and its lookups do not reach the reader. A known id answers the same `404` as one that does not exist.
- **One zone for a `datetime` timeline (unit contract).** A timeline whose start field is a `datetime` places its records, draws its axis and cuts its summary periods in the start field's `timeZone` when it names an IANA zone, else in the reader's own zone. `timeline-summary-compute` and `timeline-gantt-items` place `2026-03-01T23:30:00Z` on `2026-03-02` for `Europe/Paris` and on `2026-03-01` for `UTC`. A `date` field is unaffected.
- **The Gantt extras fail visibly (unit contract).** When the chunk holding the dependencies, milestones, critical path and summary fails to load, the timeline draws its read-failed state rather than a skeleton that never ends, and a later mount loads it again.
- **No spread over the records (unit contract).** The latest end and a summary's minimum and maximum are folded, never spread into one call, so 200,000 records compute as 2,000 do.
- **Languages.** The timeline's words exist in English and French; other languages read English.

`-013`: the timeline's lane headers read the `_display` label for a relationship column, as the grid's group headers do (DEC-175). The lane key stays the stored value; its header is the label.

`APP-PAGES-TIMELINE-010`: every date a page prints follows the page's language (`<html lang>`); the
spec reads each tick's label against the month name its own `data-timeline-tick` instant has in
French, whatever step the axis chose.

`APP-PAGES-TIMELINE-011` / `-012`: the Today tag sits in the time axis row, where the dates it is
one of are written: centred on the rule, clear of every bar. The rule itself runs the full height of
the plot. `showToday: false` draws neither rule nor tag (`-006`).

`APP-PAGES-TIMELINE-008` and `-016`: a writer's bar carries a handle at each end, a released handle
saves the nearest whole day through one records-API update, and a member is drawn no handle at all.

### Dependencies, milestones, the critical path and the summary bar (DEC-1529)

Four `props` keys of the record-bound timeline draw its dependencies, milestones, critical path and summary:

```yaml
- type: timeline
  dataSource: { table: tasks }
  props:
    startField: starts_on
    endField: ends_on
    groupBy: owner
    defaultZoom: week
    showDependencies: true # with no dependencyField, the table's dateDependencies are drawn
    milestones: true
    criticalPath: true
    summary: { function: utilization, field: hours_per_day, capacityField: daily_capacity }
```

- **Dependencies** (`-020`, `-021`): with `showDependencies: true` and no `dependencyField`, a table that declares `dateDependencies` draws one connector per link of its `predecessors`; `dependencyField` may also name a relationship from the table to itself. A connector joins two records both drawn for the reader; a predecessor she may not read draws none and is never named in her page.
- **Milestones** (`-022`): a record starting and ending on one day, or with an end and no start, is a diamond on its end date (`data-timeline-milestone`, part `timeline-milestone`).
- **Critical path** (`-023`): from the record ending last back through, at each step, the predecessor ending latest, over the records drawn for the reader; marked `data-timeline-critical="true"` on records and connectors, in the destructive colour.
- **Summary** (`-024` to `-026`): one row per lane and one for the whole timeline, a cell per period of the zoom (a day, an ISO week from Monday, a month, a quarter, a year; `data-period` is its first day). `count`, `sum`, `average`, `min`, `max`, `range`, `median` over the records overlapping the period, or `utilization` per lane: the units its records take on each of their days in the period over the largest capacity among them, a whole percent, `over` from 100%, `high` from 75%, `ok` below, `unavailable` without capacity. Computed in the browser over the records the reader sees; a field she may not read draws no summary at all.
- **Refused when the config is read** (`-027`): `Page "<page>": a timeline summary of <function> needs a field`, `Page "<page>": a timeline summary reads "<field>", which is not a number field of table "<table>"`, `Page "<page>": a timeline utilization needs a capacityField and a groupBy`, `Page "<page>": a timeline's criticalPath needs showDependencies`.

### On the shadcn/ui anatomy

shadcn/ui ships no Gantt or Timeline, so there is no counterpart to copy: the record-bound timeline is drawn in shadcn/ui's vocabulary — the card surface, its colour roles, its Badge and the `data-slot` naming — and each part is named on `data-slot` beside its own names (`-017`):

- `timeline` on the root, beside `data-component="data-timeline"`. It is drawn on the card surface: the card ground, rounded, edged by a faint ring rather than a border (`US-THEMING-ISLANDS-DATA-VIEWS`);
- `timeline-row` on each record's track;
- `timeline-bar` on each bar, beside `data-testid="timeline-bar"` and `data-timeline-item`;
- `timeline-axis` on the time axis, beside `data-testid="time-axis"` and `data-timeline-zoom`;
- `timeline-today` on the today rule, beside `data-timeline-today`;
- `timeline-handle` on each resize handle, beside `data-timeline-resize-handle`.

A bar whose record has no colour field is painted in the primary colour with its label in the primary foreground (`-018`). A bar coloured by its `colorField` keeps the author's colour and the label colour derived to read against it, so every label meets 4.5:1 against its own bar. The today rule is drawn in the primary colour, and its tag is a badge (`data-slot="badge"`) sitting in the axis row (`-019`, `-011`, `-012`). Where the badge lands on an axis date, that date is hidden — its place kept, so the other dates stay put — and no sliver of it shows beside the badge (`-019`); the axis dates are written in the muted foreground with tabular figures (`-019`).

The timeline has no header with zoom controls: switching zoom at run time is not part of this story.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/timeline/index.ts` → `timelineFields` (the composed field record), with the record-bound shape pinned by `DataTimelineSchema` in the sibling `schema.ts`
- **Prop allowlist**: `src/presentation/render/props/type-specific-props-builder.ts` and `src/presentation/render/registry/island-data-components.tsx` → `extractTimelineProps`
- **Markup**: `src/presentation/islands/timeline/timeline-view.tsx`; paint in `src/presentation/design/timeline-anatomy-classes.ts`

---

## Coverage Summary

| User Story                                                 | Title               | Spec Count | Status |
| ---------------------------------------------------------- | ------------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-TIMELINE-BASIC-TIMELINE-VIEW | Basic Timeline View | 33         | 🚧     |

> **Not in this story**: a zoom control, panning, and drag-to-reschedule. `defaultZoom` sets the scale the
> timeline opens at (`-009`).
