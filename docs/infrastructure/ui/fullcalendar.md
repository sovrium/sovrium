# FullCalendar - Calendar Component

## Overview

**Package**: `@fullcalendar/react`, `temporal-polyfill`
**Version**: @fullcalendar/react ^7.2.0, temporal-polyfill ^1.0.9
**Purpose**: MIT-licensed calendar component behind the `calendar` data view: month, week and day grids, drag-and-drop, and date clicks
**Full Reference**: https://fullcalendar.io/docs (v7 upgrade guide: https://fullcalendar.io/docs/upgrading-from-v6)

## Why FullCalendar for Sovrium

- **Month, week and day views** out of the box, with drag-and-drop in the MIT tier
- **Native React** since v7 (no Preact wrapper), SSR- and StrictMode-safe
- **TypeScript native**: every option, callback argument and render-hook info is typed and exported from `@fullcalendar/react`
- **Themeable from outside**: v7 exposes a class hook for every DOM part, which is how Sovrium keeps its own vocabulary on the grid (see below)
- **Intl-based locales**: dates and titles are formatted through `Intl` under whatever `locale` is given

## Installation

Already installed in Sovrium:

```json
{
  "dependencies": {
    "@fullcalendar/react": "^7.1.3",
    "temporal-polyfill": "^1.0.6"
  }
}
```

`temporal-polyfill` is a REQUIRED peer of v7 (FullCalendar resolves time zones with `Temporal`), and
FullCalendar does not install it for you. `@fullcalendar/core` is no longer a direct dependency:
`@fullcalendar/react` pulls it in, and nothing imports it (the version-drift gate pins the family
through `@fullcalendar/react`).

## Package Structure (v7)

In v7 the standard plugins are **subpath exports of `@fullcalendar/react`**. The separate
`@fullcalendar/daygrid`, `@fullcalendar/timegrid` and `@fullcalendar/interaction` packages stop at
6.1.21 and are not installed.

| Import                                         | Purpose                                           |
| ---------------------------------------------- | ------------------------------------------------- |
| `@fullcalendar/react`                          | The `<FullCalendar>` component, every public type |
| `@fullcalendar/react/daygrid`                  | Month grid (`dayGridMonth`)                       |
| `@fullcalendar/react/timegrid`                 | Time grids (`timeGridWeek`, `timeGridDay`)        |
| `@fullcalendar/react/interaction`              | Drag-and-drop, date clicks                        |
| `@fullcalendar/react/themes/classic`           | The classic theme's class generators (a plugin)   |
| `@fullcalendar/react/themes/classic/theme.css` | The classic theme's stylesheet                    |
| `@fullcalendar/react/skeleton.css`             | Structural CSS every theme needs                  |
| `@fullcalendar/react/locales/<code>`           | One locale bundle                                 |

## How Sovrium uses it

Everything lives in `src/presentation/islands/calendar/`, a lazy island:

| File                       | Role                                                                                 |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `calendar-island.tsx`      | Island entry: loads records, maps them to events, renders the view                   |
| `calendar-view.tsx`        | The Sovrium toolbar, the phone agenda, the `<FullCalendar>` shell, the create modal  |
| `calendar-options.ts`      | Static options: plugins, locales, view formats, grid geometry, `now`, `slotDuration` |
| `calendar-dom-classes.ts`  | The class hooks that put the stable `fc-*` names back on the DOM                     |
| `calendar-stylesheet.ts`   | Delivers `skeleton.css` + the classic `theme.css` (imported `with { type: 'text' }`) |
| `calendar-interactions.ts` | Record click, drag-persist (`eventDrop` + `revert()`), create-table resolution       |
| `use-calendar-state.ts`    | The toolbar ↔ calendar wiring, the date-click modal, the phone agenda                |
| `record-to-event.ts`       | Records → event inputs (no FullCalendar runtime import)                              |

### CSS: delivered by the island, themed by the site stylesheet

v7 no longer injects CSS from JavaScript. The island prepends one `<style>` holding `skeleton.css`
and the classic `theme.css` to `<head>` the first time a calendar mounts, so pages without a calendar
download none of it. The classic `palette.css` is **not** loaded: the theme reads every colour from
`--fc-classic-*` variables, and `src/infrastructure/css/theme/calendar-styles.ts` (part of the
compiled site stylesheet) binds each of them to an `--sv-*` design token on `.fc`. A tenant's
`app.design` and the dark scheme therefore reach the calendar through the tokens, and no
FullCalendar factory colour can appear. Leaving a variable out of that bridge leaves the property
unresolved — there is no FullCalendar fallback behind it.

### Class names: restored through class hooks

v7's DOM carries hashed utility classes only (`fc-classic-YjJ`); the v6 names (`.fc-event`,
`.fc-daygrid-day`, …) are gone. Every `*Class` option is a class hook whose output is **joined** with
the theme's own classes, so `calendar-dom-classes.ts` puts back the names Sovrium depends on — the
calendar specs locate by them, and the theming stylesheet selects them:

| Name                                                                        | Hook                                                              |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `.fc`                                                                       | `class` (calendar root)                                           |
| `.fc-view`, `.fc-<viewType>-view`, `.fc-daygrid` / `.fc-timegrid`           | `viewClass`                                                       |
| `.fc-event` (+ `-draggable`, `-start`, `-end`, `-past`, `-today`, …)        | `eventClass` — on the event root only                             |
| `.fc-event-main`, `.fc-event-time`, `.fc-event-title`                       | `eventInnerClass`, `eventTimeClass`, `eventTitleClass`            |
| `.fc-daygrid-block-event`, `.fc-daygrid-dot-event`, `.fc-daygrid-event-dot` | `rowEventClass`, `listItemEventClass`, `listItemEventBeforeClass` |
| `.fc-daygrid-day` (+ `.fc-day-today`, `.fc-day-other`)                      | `dayCellClass`                                                    |
| `.fc-timegrid-col`, `.fc-timegrid-slot-lane`, `.fc-timegrid-slot-label`     | `dayLaneClass`, `slotLaneClass`, `slotHeaderClass`                |
| `.fc-timegrid-now-indicator-line`                                           | `nowIndicatorLineClass`                                           |
| `.fc-col-header-cell`                                                       | `dayHeaderClass`                                                  |

Day cells are `div[role=gridcell][data-date]` in v7, not `<td>` — locate a day with
`[data-date="YYYY-MM-DD"]`.

## v6 → v7 deltas that matter here

| v6                                                             | v7                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `@fullcalendar/daygrid` / `timegrid` / `interaction`           | `@fullcalendar/react/daygrid` / `timegrid` / `interaction`                                             |
| `@fullcalendar/core/locales/fr`                                | `@fullcalendar/react/locales/fr`                                                                       |
| CSS injected at runtime                                        | Host delivers `skeleton.css` + a theme's `theme.css`                                                   |
| `--fc-border-color`, `--fc-event-bg-color`, …                  | Theme variables (`--fc-classic-*`); per event, `--fc-event-color` / `--fc-event-contrast-color` inline |
| `*ClassNames` (arrays)                                         | `*Class` (string or generator), joined with the theme's                                                |
| Event `backgroundColor` / `borderColor` / `textColor`          | Event `color` / `contrastColor` (no separate border colour)                                            |
| `slotLabelFormat`                                              | `slotHeaderFormat`                                                                                     |
| `headerToolbar` shown by default                               | Off by default                                                                                         |
| `DatesSetArg`, `EventClickArg`, `EventDropArg`, `DateClickArg` | `DatesSetInfo`, `EventClickInfo`, `EventDropInfo`, `DateClickInfo` (all from `@fullcalendar/react`)    |
| `useRef<FullCalendar>`                                         | `useRef<CalendarRef>`; `getApi()` unchanged                                                            |
| Month row shrinks to content under `height: 'auto'`            | `width / aspectRatio / 6` tall — Sovrium sets `aspectRatio: 1.9`                                       |
| Time-slot height from CSS                                      | Measured label height, floored by `slotMinHeight` — Sovrium sets 24                                    |
| Week title `Sep 21 – 27, 2026`, header `Mon 9/21`              | `September 2026`, `Mon 21` — Sovrium pins the v6 formats in `views`                                    |
| Time-grid label `all-day`                                      | `All-day` (English default; locale bundles keep their own word)                                        |

Behaviour Sovrium relies on that did NOT change: `datesSet` fires on mount and on every navigation;
`eventDrop` fires after the move and `info.revert()` undoes it; with the default `timeZone: 'local'`,
`event.start`, `info.date` and `view.currentStart` are local `Date`s exactly as in v6; the default
event time formats (`10a` in a day grid, `10:00` in a time grid) are unchanged; FullCalendar decides
defaults by KEY PRESENCE, so an explicit `slotDuration={undefined}` still shadows the time grid's own
default (spread the key only when it is set).

## Best Practices for Sovrium

1. **Never select a hashed `fc-classic-*` class**, in CSS or in a spec — add a class hook instead.
2. **Bind every `--fc-classic-*` variable** in `calendar-styles.ts` when the theme gains one.
3. **Keep options module-level** (`calendar-options.ts`) so references stay stable across renders.
4. **Keep `record-to-event.ts` free of FullCalendar runtime imports** — it runs eagerly; FullCalendar is lazy-only (the Island Payload Budget asserts it).
5. **Pin a format explicitly** when the toolbar caption or a header depends on it; defaults move between majors.
6. **Persist drag changes** in `eventDrop` and call `info.revert()` on failure.

## Common Pitfalls

- Forgetting `temporal-polyfill`: v7 fails at import without it.
- Importing `palette.css`: it would put FullCalendar's factory colours back under the tokens.
- Styling `.fc-event` without the class hook: the v7 DOM has no such class on its own.
- Locating a day with `td[data-date]`: day cells are `div`s in v7.
- Passing `undefined` to an option to "unset" it (see key presence above).

## References

- Documentation: https://fullcalendar.io/docs
- Upgrading from v6: https://fullcalendar.io/docs/upgrading-from-v6
- React: https://fullcalendar.io/docs/react
- Class-name hooks: https://fullcalendar.io/docs/classname-input
- GitHub: https://github.com/fullcalendar/fullcalendar
