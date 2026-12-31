# Data Calendar

> **Feature Area**: Pages - Calendar Component
> **Schema**: `src/domain/models/app/pages/components/index.ts#calendar`
> **E2E Specs**: `specs/pages/data-components/data-calendar.spec.ts`

---

## Overview

Sovrium pages can include calendar components that bind to table data and display records on a date grid. Each record is positioned based on a date/datetime field, with optional support for multi-day events via an end-date field. The calendar supports month, week, and day view modes, event coloring, click actions, and drag-to-reschedule. The calendar is a page section component (`type: 'event-calendar'`) that composes existing schemas (DataSource, Action) with calendar-specific configuration for date mapping, event display, and interaction.

**Competitive context**: Airtable's Calendar view, Notion's Calendar database view, and Google Calendar all render events on a date grid. Sovrium's approach maps a table's date field to calendar positions entirely via configuration, requiring no custom code. Unlike SaaS-dependent solutions, everything runs self-hosted.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR: Data Calendar

**As a** developer,
**I want to** configure a calendar component on a page with date mapping, event display, and interaction,
**so that** I can offer users a date-grid view of records without writing any code.

### Configuration

```yaml
pages:
  - id: event-calendar
    name: event-calendar
    path: /events
    components:
      - type: event-calendar
        dataSource:
          table: events
        dateField: startDate
        endDateField: endDate
        labelField: title
        colorField: category
        defaultView: month
        calendarEvent:
          onEventClick:
            type: navigate
            path: /events/$record.id
            onSuccess:
              toast:
                message: Opening event details
                variant: info
            onError:
              toast:
                message: Could not open event
                variant: error
        calendarInteraction:
          onDateClick:
            type: crud
            operation: create
            table: events
            onSuccess:
              toast:
                message: Event created
                variant: success
            onError:
              toast:
                message: Failed to create event
                variant: error
          timeSlotInterval: 60
          showCurrentTimeIndicator: true
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CALENDAR-001                       | `type: 'event-calendar'` is a valid component type in page components                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-CALENDAR-002                       | `dataSource.table` binds the calendar to a table                                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-CALENDAR-003                       | `dateField` maps a record's date/datetime field to calendar position                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-CALENDAR-004                       | `endDateField` enables multi-day events spanning across cells                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CALENDAR-005                       | `defaultView` sets the initial view mode (month, week, day)                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CALENDAR-006                       | Navigation buttons (previous, next, today) change the visible period                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-CALENDAR-007                       | `labelField` renders the record field value as the event label                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-CALENDAR-008                       | `colorField` maps field values to event background colors                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CALENDAR-009                       | Multi-day events span across date cells from dateField to endDateField                                                                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CALENDAR-010                       | `maxEventsPerDay` on an `event-calendar` is refused when the config is read, naming the calendar, saying the key has been removed and to delete it; without it a month cell draws the events that fit, the rest of the day counted in a "+N more"                                                                                                                                               | ✅     |
| APP-PAGES-CALENDAR-011                       | `onEventClick` triggers a navigation or modal action on event click                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-CALENDAR-012                       | `onDateClick` triggers a create action with the clicked date pre-filled                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-CALENDAR-013                       | Dragging an event to a different date updates the `dateField`                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CALENDAR-014                       | Week/day views show time slots based on `timeSlotInterval`                                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-CALENDAR-015                       | `showCurrentTimeIndicator` renders a line at the current time                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CALENDAR-016                       | The week and day views render rather than throwing on a slot duration                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-CALENDAR-017                       | A timed view honours the slot interval and the now-indicator                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-018                       | Event text in the week view stays legible on its fill in the light and the dark palette                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-CALENDAR-019                       | On an English page the controls read Today, Month, Week and Day in title case                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CALENDAR-020                       | On a French page the four controls read in French: Aujourd’hui, Mois, Semaine, Jour                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-CALENDAR-021                       | The active view stays marked as pressed whatever the page language                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-CALENDAR-022                       | On a French page the period title names the month in French                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CALENDAR-REGRESSION                | User can complete full calendar workflow end-to-end                                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-2              | A visitor reads the events of a week in either palette                                                                                                                                                                                                                                                                                                                                          | [ ]    |
| APP-PAGES-CALENDAR-CAPTIONS-REGRESSION       | A French reader switches the calendar view with French controls                                                                                                                                                                                                                                                                                                                                 | [ ]    |
| APP-PAGES-CALENDAR-023                       | An all-day range drawn from two `date` fields covers its end date (the last day is included) and not the day after                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-CALENDAR-RANGE-REGRESSION          | A manager reads a two-week leave to its last day                                                                                                                                                                                                                                                                                                                                                | [ ]    |
| APP-PAGES-CALENDAR-024                       | On a phone a month calendar reads as an agenda: the events stack in date order, each title in full, and the page does not scroll sideways                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-CALENDAR-025                       | `onEventClick` with `openSheet` opens the named drawer on the clicked record                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-026                       | A `colorField` naming a multi-select is refused at boot, naming the field and asking for a single-select                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-CALENDAR-027                       | On a phone the view switch offers Agenda ahead of the other views and marks it as the view it draws, never Month, and switching to Week draws the week and leaves Agenda unpressed                                                                                                                                                                                                              | ✅     |
| APP-PAGES-CALENDAR-028                       | On a phone, where the switch offers Agenda, it offers no Month (whose seven-column grid a phone cannot read), while a desktop keeps Month and offers no Agenda                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-3              | A content lead reads the month on a phone and opens a piece from it                                                                                                                                                                                                                                                                                                                             | [ ]    |
| APP-PAGES-CALENDAR-REGRESSION-4              | On a phone the view switch names the view it draws                                                                                                                                                                                                                                                                                                                                              | [ ]    |
| APP-PAGES-CALENDAR-REGRESSION-5              | A phone offers the agenda where a desktop offers the month                                                                                                                                                                                                                                                                                                                                      | [ ]    |
| APP-PAGES-CALENDAR-029                       | An event `navigate` path whose record value points off-site (`//host/…`, `https://host/…`) or at a script (`javascript:…`) does not navigate, while a path on this site does                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-6              | A reader clicks through a month of sessions and only ever lands on this site                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-030                       | An escaped record token (`\$record.slug`) in an event `navigate` path is followed as the token itself, without the backslash, while an unescaped token beside it is filled from the event's record                                                                                                                                                                                              | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-7              | A trainer opens a clinic whose handbook link quotes a record token as written                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-CALENDAR-031                       | A `date` field draws an all-day event with no time label, whatever the reader time zone, while a `datetime` keeps its time                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-CALENDAR-032                       | An event chip with no `colorField` is filled with the secondary surface and written in its foreground in either scheme, its timed dot keeps the theme `primary`, and a `colorField` chip keeps its option colour                                                                                                                                                                                | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-8              | A reader in Paris finds a due date as an all-day event and a review at its time                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-9              | A team reads its due dates in the colours of its own theme, in either scheme                                                                                                                                                                                                                                                                                                                    | [ ]    |
| APP-PAGES-CALENDAR-033                       | A `datetime` event sits on the day and at the time of the operator time zone (`SOVRIUM_TIMEZONE`), or of the zone its field declares, whatever the reader's browser zone, as in the grid; an all-day `date` event is unchanged                                                                                                                                                                  | ✅     |
| APP-PAGES-CALENDAR-REGRESSION-10             | A dispatcher in Tokyo reads the site visits on the days and at the times of the New York office                                                                                                                                                                                                                                                                                                 | [ ]    |
| APP-PAGES-CALENDAR-034                       | A calendar over a table the visitor may not read renders nothing of that table: no island, and no field of the table named in the page                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CALENDAR-035                       | A calendar over a readable table carries neither the name nor the options of a field its reader may not read, nor the name of a date field she may not read                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CALENDAR-HIDDEN-FIELD-REGRESSION   | A member reads a deal calendar that names no field she may not read                                                                                                                                                                                                                                                                                                                             | [ ]    |
| APP-PAGES-CALENDAR-REGRESSION-11             | A calendar shows nothing of a table its visitor may not read                                                                                                                                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-036                       | An event drops every part of its template naming a field its reader may not read (an `onEventClick` path built from it), as a list row template does, and the page names neither that field nor its label                                                                                                                                                                                       | ✅     |
| APP-PAGES-CALENDAR-EVENT-TEMPLATE-REGRESSION | A member reads hearings whose events name no field she may not read                                                                                                                                                                                                                                                                                                                             | [ ]    |
| APP-PAGES-CALENDAR-037                       | `type: calendar` with `dataSource` and `dateField` is refused at boot, naming `type: event-calendar` and saying every key carries over                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-CALENDAR-038                       | The toolbar is drawn from shadcn/ui's parts: a button group of two outline arrows named for their periods, an outline Today button and a toggle group of the views, the view on screen pressed                                                                                                                                                                                                  | ✅     |
| APP-PAGES-CALENDAR-039                       | Today is marked by a circle in the primary colour, the weekday heads are written in the muted foreground and the grid is ruled in the border colour                                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-CALENDAR-040                       | The arrow keys walk the view switch as one tab stop, and Enter presses the view in focus                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-CALENDAR-041                       | Today's cell lies on the same ground as the other days in the month view, with no highlight wash of its own, and today's column lies on the page background in the week view                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-CALENDAR-042                       | The month is announced as a table of day cells, its weekday heads column headers and each day a named cell, and nothing in it claims to be a grid                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-CALENDAR-043                       | A month-view chip reads its time as `HH:mm` on the 24-hour clock of the slot labels (`08:00`, `09:30`, `14:00`, never `08` or `9:30a`), and where a chip is narrow its title ends in an ellipsis while its time stays whole                                                                                                                                                                     | ✅     |
| APP-PAGES-CALENDAR-044                       | A month calendar set in a column narrow enough that its day cells fall under 60px still prints each chip's whole `HH:mm` time, and only the title gives way, ending in an ellipsis                                                                                                                                                                                                              | ✅     |
| APP-PAGES-CALENDAR-045                       | Where a month chip has room for its time and little else (a calendar in the first of two columns on a 768px tablet, day cells about 55px wide), the title it cuts keeps at least its first letter and ends in a whole ellipsis inside the chip; a chip with less room than that draws its time alone, never a sliver of a letter (`08:00 I`), nor a clipped letter with no ellipsis (`09:30 M`) | ✅     |

**Event contrast (018).** The week view holds event text to 4.5:1, the ratio required of body text, in both palettes.

**Controls in the page's language (019–022).** The calendar writes four words itself: the button that returns to the current period and the three view switches. Everything else a calendar shows is either authored (the event labels) or a date. Those four words follow the page's language, the `lang` of the page (`meta.lang`), exactly as a grid's own toolbar captions do:

| Control        | English page | French page |
| -------------- | ------------ | ----------- |
| Current period | Today        | Aujourd’hui |
| Month view     | Month        | Mois        |
| Week view      | Week         | Semaine     |
| Day view       | Day          | Jour        |

A language the calendar has no captions for keeps the English ones. The caption is each control's accessible name, so a screen reader announces the same word a sighted reader sees. Switching language never loses the state of the switch: the view on screen is the one marked as pressed (021). The period title is a date, and a date follows the page's language too: a French month view is titled with the French month name (022).

### The chrome on the shadcn/ui anatomy (`-032`, `-038` … `-041`)

FullCalendar draws the grid and its events; the chrome around it is shadcn/ui's. The toolbar, `data-calendar-toolbar`, holds a `button-group` of two outline icon `button`s with chevron glyphs, named for the period each opens; an outline `button` for Today; the period title; and a `toggle-group` whose `toggle-group-item`s are the views, each keeping `data-calendar-view` and marking the view on screen with `aria-pressed` (`-038`, `-021`). The switch is one tab stop: the arrow keys move between its items and Enter or Space presses the one in focus (`-040`).

In the grid, the weekday heads are written in the muted foreground, the hairlines are drawn in the border colour, and today's day number sits in a circle filled with the primary and written in its foreground (`-039`). An event with no `colorField` is filled with the secondary surface and written in its foreground, as shadcn/ui draws an event, while a timed event's dot keeps the primary and an option colour still tints its event (`-032`). The `[data-calendar-toolbar]`, `[data-calendar-view]`, `role="table"` / `columnheader` / `row` / `cell` and `.fc-event` hooks stay.

Today is marked by its number's circle alone: its cell carries none of FullCalendar's pale-yellow wash and lies on the ground its neighbours lie on in the month view, and in the week view today's column lies on the page background (`-041`).

### The grid's roles follow FullCalendar (`-042`)

FullCalendar gives the month view `role="table"` and each day `cell`. The island lets those roles stand: the month is announced as a table, as FullCalendar draws it.

**Why upstream is followed.** The ARIA `grid` role is an interactive widget: it tells a screen reader that the arrow keys move between cells, and its user presses them. FullCalendar 7 gives its day grid no such keyboard model, and Sovrium adds none (the only arrow keys the calendar answers walk the toolbar's view switch, `-040`). A `grid` that the arrow keys cannot walk promises an interaction it does not keep, which is why upstream uses `table`. Overriding the roles would also not follow from shadcn/ui's anatomy: shadcn's names are canonical for the chrome, and these roles are FullCalendar's, so rewriting them would be a divergence from the library that draws the grid, carried by hand on every upgrade. Should the calendar one day gain a real cell-to-cell keyboard model, `grid` becomes correct again, together with that behaviour and its own criterion.

`-042` holds the outcome: the month is one `table`, its seven weekday heads are `columnheader`s, its days are `cell`s of its `row`s, a day keeps its accessible name (`September 24, 2026`), and no `grid` or `gridcell` is left.

### An all-day range ends on its end date (`-023`)

The end of a `date` range is inclusive: a leave from 3 to 17 September, held in two `date` fields, is drawn to the 17th (DEC-186), as every person who fills a leave form reads it. A `datetime` end stays the instant it names.

### A phone, a click, a colour (`-024` … `-026`)

Below the small breakpoint a month calendar reads as an agenda, each event on its own line under its day, with no key; `onEventClick` takes `openSheet` like a grid row; `colorField` must name a single-select (DEC-202). Pointers: `src/presentation/islands/calendar/` (a list rendering below the breakpoint; the event click dispatches `sovrium:open-drawer` as `list-row-click.ts` does), and a sibling `*-validation.ts` of `component-types/data/calendar/` for the refusal.

### The phone's switch: Agenda, and no Month (`-027`, `-028`)

On a phone the agenda IS the month — the same range, drawn a way a phone can read — so the view switch offers Agenda ahead of the other views, presses it while the agenda is drawn, and offers no Month (`-028`), whose seven columns would clip every title to a few letters. A desktop keeps Month and offers no Agenda.

- _Rejected: keep Month on a phone as a way to see the grid anyway._ The grid is the view a phone cannot read; offering it is offering a broken view, and a reader who wants the grid has a wider screen for it.

### An event click stays on this site (`-029`)

`calendarEvent.onEventClick: navigate` fills its path with the event record's values. The filled path is held to the list item's rule — a path on this site; anything else does not navigate and the reader stays on the calendar, on the month grid and on the phone agenda alike. The kanban card and the gallery card take the same rule (`APP-PAGES-KANBAN-034`, `APP-PAGES-GALLERY-023`).

### An escaped token in an event path is followed as written (`-030`)

A backslash directly before a record token prints the token itself, without the backslash, wherever a record fills the text — the rule a page's own text follows (DEC-241). The event path honours the escape like every other surface a record fills: `\$record.slug` is followed as `$record.slug`, and an unescaped token beside it is still filled.

### Implementation References

- **Agenda in the view switch** (`APP-PAGES-CALENDAR-027`, DEC-221): `calendar-view.tsx` draws the agenda on a phone when the active view is the month, and `CalendarViewSwitch` (`src/presentation/islands/calendar/calendar-toolbar.tsx`) offers `Agenda` ahead of the other views and presses it while the agenda is drawn; the caption joins `views` in `calendar-captions.ts` (English `Agenda`, French `Agenda`).
- **No Month on a phone** (`APP-PAGES-CALENDAR-028`, DEC-222): `CalendarViewSwitch` drops `month` from the views it renders when the phone viewport offers `agenda`; a config whose only view is `month` still draws the agenda and offers it alone.
- **Schema**: `src/domain/models/app/pages/components/index.ts#calendar`

---

## Coverage Summary

| User Story                             | Title         | Spec Count | Status |
| -------------------------------------- | ------------- | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-CALENDAR | Data Calendar | 45         | ✅     |
| **Total**                              |               | **45**     |        |
