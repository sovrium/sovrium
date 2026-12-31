# Action Type: Calendar

> **Feature Area**: Automations - Calendar Action
> **Schema**: `src/domain/models/app/automations/actions/calendar/index.ts`

## Overview

The calendar action reads iCalendar (RFC 5545, `.ics`) feeds into tables and writes `.ics` files. `importIcs` fetches a feed and upserts one row per event, matched on the event's `UID`; `exportIcs` builds a file holding one event, which a later step attaches to an email. The other direction — publishing a table as a feed calendar apps subscribe to — is a table option, `calendarFeed`, not an action: see [the table calendar feed story](../../../tables/table-calendar-feed.md).

## Operators

| Operator    | Description                                         | User Story                     |
| ----------- | --------------------------------------------------- | ------------------------------ |
| `importIcs` | Upsert the events of an iCalendar feed into a table | [import-ics.md](import-ics.md) |
| `exportIcs` | Build an `.ics` file holding one event              | [export-ics.md](export-ics.md) |

## Implementation References

- **Schema**: `src/domain/models/app/automations/actions/calendar/` (import-ics, export-ics)
- **Index**: `src/domain/models/app/automations/actions/calendar/index.ts`
