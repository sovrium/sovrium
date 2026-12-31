# Design System — `calendar`

> **Feature Area**: Design System — the form control that shows a month of days to pick one date, a range, or several
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/day-calendar.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/calendar.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Calendar

---

## Overview

In shadcn/ui a **Calendar** is a month of days a reader picks from — the grid inside its Date Picker, usable on its own — and `calendar` is that day grid. The event view, which places records on a month, week or day grid, is `event-calendar`.

An event-view key on a `calendar` (`dataSource`, `dateField`, `endDateField`, `defaultView`, `labelField`, `colorField`, `maxEventsPerDay`, `calendarEvent`, `calendarInteraction`, `dayMinHeight`, `autoSave`, `search`, `responsive`) is refused naming `event-calendar`; the nested `onEventClick`, `onDateClick`, `timeSlotInterval` and `showCurrentTimeIndicator` are refused with their parent.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-CALENDAR: a month of days to pick from

**As a** schema author,
**I want to** place a month grid on a page where a reader picks one date, a range, or several dates, within the dates I allow,
**so that** a booking, a delivery slot or a set of availabilities is chosen inline, in the reader's language, without a popover.

### What is picked, and in what shape

`mode` is `single` (the default), `range` or `multiple`, and `defaultValue` takes the matching shape: an ISO date, `{ from, to }`, or a list of ISO dates. The grid opens on the month of the value, with it selected, under a caption in the page's language (`-002`). A range marks both ends and every day between, and two presses pick a new one (`-003`); `multiple` toggles days one by one (`-004`). A `defaultValue` whose shape does not match `mode` is refused at validation, naming both keys (`-009`).

### What may not be picked

`minDate` and `maxDate` (the house spellings; react-day-picker calls them `min` and `max`) bound the pickable days, and `disabled` removes more: `before`, `after`, `daysOfWeek` (0 for Sunday to 6) and `dates`. A disabled day cannot be pressed (`-005`).

### Layout and locale

`months` shows one to three consecutive months side by side (`-006`; the house spelling of `numberOfMonths`). `weekStartsOn` sets the first column; by default it follows the locale of the page, Sunday for `en-US` and Monday for `fr-FR` (`-007`). `captionLayout: dropdown` turns the caption into month and year selects. The locale comes from `languages`; dates cross the island edge as ISO strings and date-fns stays inside the wrapper.

### It takes part in a form

`name` gives the selection a form value: the grid writes it to a hidden input of that name as ISO text — one date, `from/to`, or a comma-separated list — so a surrounding form posts it like any other control (`-008`).

### Configuration

Components of a page, one per fence: a single date bounded and thinned by `disabled`, then a two-month range.

```yaml
type: calendar
name: delivery_date
defaultValue: '2026-10-14'
minDate: '2026-10-13'
maxDate: '2026-11-30'
disabled:
  daysOfWeek: [0, 6]
```

```yaml
type: calendar
name: stay
mode: range
months: 2
defaultValue:
  from: '2026-10-19'
  to: '2026-10-23'
```

A pickup grid thinned by `disabled` alone — no pickup before or after the season, on a Sunday, or on the two public holidays:

```yaml
type: calendar
disabled:
  before: '2026-10-13'
  after: '2026-12-19'
  daysOfWeek: [0]
  dates: ['2026-11-01', '2026-11-11']
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                    | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-002        | The grid opens on the month of the default value (`defaultValue`) with that day selected, and a caption in the page language | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-003        | In `range` mode both ends and every day between are selected, and two presses select a new range                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-004        | In `multiple` mode each press toggles one day, leaving the others selected                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-005        | A day outside the `minDate`–`maxDate` bounds or on a disabled weekday (`disabled.daysOfWeek`) cannot be pressed              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-006        | `months: 2` shows two consecutive month grids                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-007        | The first column follows the page's locale by default, and `weekStartsOn: 1` puts Monday first on an English page            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-008        | `name` writes the selection to a hidden input of that name as ISO text                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-009        | A `defaultValue` whose shape does not match `mode` is refused at validation, and the message names `defaultValue` and `mode` | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-REGRESSION | A customer picks a weekday delivery date and a two-month stay in French, and both reach the form as ISO dates                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-011        | A calendar starts its week on the same day as a date picker on the same page, as the server reads it from the page language  | ✅     |

### Implementation Notes

- **Distinct from its neighbours.** `date-picker` and `date-range-picker` are a field with a popover; `event-calendar` places records. This type is the grid itself, inline.
- **Numbered from 002.** `APP-DESIGN-SYSTEM-COMPONENT-CALENDAR-001` is the v1 styling contract of the event view in the data category's story; the day grid's criteria start after it.
- **Dependency.** The island wraps react-day-picker; date-fns is import-banned outside the wrapper.

### Implementation References

- **Related**: [`date-range-picker`](./date-range-picker.md), the event view now named `event-calendar`
