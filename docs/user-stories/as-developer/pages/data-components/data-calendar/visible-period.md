# Data Calendar — The Period It Shows

> **Feature Area**: Pages - Calendar Component (reading the records)
> **Schema**: `src/domain/models/app/pages/components/component-types/data/calendar/fields.ts` (no key: the engine decides what is read)
> **E2E Specs**: `specs/pages/data-components/data-calendar/visible-period.spec.ts`

---

## Overview

A calendar draws a period: a month, a week or a day. It shows every event of that period, however many records the table holds outside it, and when the reader moves to another period it shows that period's events in place, without loading the page again.

---

## US-PAGES-DATA-COMPONENTS-DATA-CALENDAR-VISIBLE-PERIOD: Every event of the period on screen

**As a** developer,
**I want to** have a calendar show every event of the period its reader looks at,
**so that** a busy table never loses an event the reader is looking for.

### Configuration

```yaml
pages:
  - name: calendar
    path: /calendar
    components:
      - type: event-calendar
        dataSource: { table: events }
        dateField: starts_at
        endDateField: ends_at
        labelField: title
        defaultView: month
```

No key is involved: which records a calendar reads, and when, is the engine's.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                             | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-CALENDAR-PERIOD-001        | A calendar over a table of more than a hundred events shows, when its reader moves on to a later month, every event of that month, with no document load                                                                                                              | ✅     |
| APP-CALENDAR-PERIOD-002        | A month holding more than a hundred events shows all of them, each drawn or counted in its day's +N more, the first one in the table drawn                                                                                                                            | ✅     |
| APP-CALENDAR-PERIOD-003        | Moving back to an earlier month and forward again shows each month's events in full, however the table orders them, on the same page                                                                                                                                  | ✅     |
| APP-CALENDAR-PERIOD-004        | Moving to a month of 250 events reads its events in one request, on the same page, and a day too full to draw shows +N more where N is exactly the number of its events not drawn, and opening it lists them all                                                      | ✅     |
| APP-CALENDAR-PERIOD-005        | Opening a month of 340 events reads it in one request on both engines; the answer carries, for each day on screen, no more than its cell draws and a few read ahead, fewer than the month holds, and every event is drawn or counted in its day's +N more             | ✅     |
| APP-CALENDAR-PERIOD-006        | Each day's events, drawn or counted, equal the database's count of that day's events the reader may read: events her row rule hides and events in the trash are never drawn or counted                                                                                | ✅     |
| APP-CALENDAR-PERIOD-007        | Opening a day's +N more lists every event of that day, earliest start first, reading that day alone in at most one request                                                                                                                                            | ✅     |
| APP-CALENDAR-PERIOD-008        | An event spanning several days is counted on each day it covers, and listed when any of those days' +N more is opened                                                                                                                                                 | ✅     |
| APP-CALENDAR-PERIOD-009        | Opening a week of 150 timed events reads it in one request and draws every event in its time slot                                                                                                                                                                     | ✅     |
| APP-CALENDAR-PERIOD-010        | A day is cut in the time zone the date field reads in (its own zone, else the instance's), never the browser's, and accounts for the database's count of that day                                                                                                     | ✅     |
| APP-CALENDAR-PERIOD-011        | An event the reader creates on a packed day is drawn or counted in that day at once, the day matching the database's count, with no document load                                                                                                                     | ✅     |
| APP-CALENDAR-PERIOD-012        | A week whose one day holds more events than one answer carries receives fewer of that day's events than it holds, draws each in its slot or counts it in a +N more, and opening the day's +N more reaches every one                                                   | ✅     |
| APP-CALENDAR-PERIOD-013        | The records API answers a period's days with at most a bounded number of records per day, whether or not the caller names one, each day's true count and the period's true total; a day's records come in pages that together list every one once, in the day's order | ✅     |
| APP-CALENDAR-PERIOD-014        | A day holding more tied events than its cell draws shows the first ones by start, the longer first, then the order they were created in, whatever their titles or case, and lists them in that order, on both databases                                               | ✅     |
| APP-CALENDAR-PERIOD-015        | Asking the days of a table whose records carry no id is refused as a malformed request that names the missing id                                                                                                                                                      | ✅     |
| APP-CALENDAR-PERIOD-016        | A date field offering a time picker places each record on the day it stores, whatever the zone of the instance                                                                                                                                                        | ✅     |
| APP-CALENDAR-PERIOD-017        | The pagination of a day window describes its own answer: a period's answer is one page as wide as the most records it answers for a day, ignoring an offset, and a day's pages count that day and lead from one to the next until every record is listed once         | ✅     |
| APP-CALENDAR-PERIOD-018        | A page of one day's records carries that day's true count alone, while the period's answer counts every day of the period                                                                                                                                             | ✅     |
| APP-CALENDAR-PERIOD-019        | Another person's new event on a packed day whose list is closed is counted in that day at once on a signed-in reader's calendar, as the database counts the day, by one read and no document load; that read costs at most 4 statements, and asked again no more      | ✅     |
| APP-CALENDAR-PERIOD-REGRESSION | A coordinator plans a season of events and finds every one of them, month after month                                                                                                                                                                                 | ✅     |

### Implementation Notes

- The page's first read and every later one go through the read use-cases as the reader, so a permission or a field rule holds for each period exactly as for the first.
- `dataSource.limit` caps no calendar, as it caps no board or timeline: a cap with nothing to reveal the rest is the silent loss this story is about.
- **The window** (from `-004`): a month cell shows the events that fit, the number being the engine's; each day's count is the database's, over every record the reader may read. The answer for a period carries each day's first events and its count, never the whole period: its rows grow with the days on screen, not with the events in the table.
- **A day's order**: earliest start first; at an equal start, the longer event first; then the order the records were created in, the same on both databases. The calendar draws and lists in that order, never by title, so "+N more" opens on the ones after the events a cell draws.
- **A day's zone**: the zone the date field reads in (its own `timeZone`, else the instance's), never the browser's. A date field is its stored day, with or without a time picker.
- **An event spanning days** counts on each day it covers; one ending exactly at midnight does not cover the day that starts then.
- **What `pagination` says** (`-017`): a period's answer is one page, as wide as the most records it answers for a day, with the period's true total; a day's page counts that day, with its offset, its pages and a next page while records remain.
- **A day's page counts its own day** (`-018`): the other days' counts come from the period's answer, which a write reads again.
- **Every answer is bounded by the days asked**: a day answers at most the engine's number of records, whatever the caller asks, with its true count; a client asking without a number per day gets that bound, never every record, and a day's own records come a page at a time. A cell's draw and the few read ahead are engine numbers, never keys.
- **Week and day views** read their period in one request and draw every timed event in its slot up to that bound; a day holding more counts the rest in a +N more that opens the day's list. Their all-day row behaves as a month cell.
- **A table whose records carry no id** cannot be read by day: the request is refused, naming the missing id.
- **Writes**: the reader's own create, move or delete shows in its day's count from the write's own answer, with no document load (`-011`). Another person's change is followed by the page's connection and counted in its day at once, by one read (`-019`).
- **The phone agenda** lists each day up to the same bound, the rest in a +N more.

### Implementation References

- **Decision**: DEC-1696 point 1, DEC-1765 in `docs/user-stories/decisions.md`
- **Island**: `src/presentation/islands/calendar/use-calendar-records.ts`, through the shared records hook `src/presentation/islands/hooks/use-records-query.ts`
