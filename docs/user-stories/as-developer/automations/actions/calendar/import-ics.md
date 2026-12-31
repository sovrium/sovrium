# Calendar Operator: importIcs

> **Feature Area**: Automations - Calendar Action
> **Schema**: `src/domain/models/app/automations/actions/calendar/import-ics.ts`

## US-AUTOMATIONS-ACTIONS-CALENDAR-IMPORT-ICS: Import an iCalendar Feed Into a Table

**As a** developer,
**I want to** pull the events of an external calendar feed into a table on a schedule,
**so that** meetings booked in another calendar — a Proton booking page, a shared Google calendar — appear in the app as rows, kept current without a hand-written parser.

### Why the other mechanisms do not cover the need

| Existing mechanism                                             | Why it does not import a calendar                                                                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `http/get` then `code/runTypescript` then `record/batchUpsert` | Works, but every app writes its own RFC 5545 parser (line unfolding, text unescaping, `TZID` times, all-day ends), and re-running it every few minutes rewrites every row and fires every update automation. |
| CSV import (`tables[].import`)                                 | A person uploads a file by hand; nothing polls a feed.                                                                                                                                                       |

### Comparable products

| Product          | How a calendar feed is imported                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **n8n**          | `iCalendar` node only CREATES `.ics` files; importing a feed is an HTTP node plus a community parser node or a Code node.                   |
| **Zapier, Make** | "New event in iCalendar feed" triggers on new events only: changed or moved events are not seen, which users report as the main limitation. |
| **Airtable**     | No feed import; users go through Zapier or a sync service.                                                                                  |

Matching on the event's `UID` is what lets a re-run see a moved meeting as the same row, which the trigger-on-new-only products cannot.

### Configuration

```yaml
tables:
  - id: 1
    name: meetings
    fields:
      - { id: 1, name: ics_uid, type: single-line-text, unique: true }
      - { id: 2, name: title, type: single-line-text }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
      - { id: 5, name: notes, type: long-text }
      - { id: 6, name: room, type: single-line-text }
    calendarFeed: { start: starts_at, end: ends_at, title: title, description: notes }
automations:
  - name: pull-proton-bookings
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - name: importBookings
        type: calendar
        operator: importIcs
        props:
          url: $env.PROTON_ICS_URL
          table: meetings
          matchField: ics_uid
          map: { location: room } # added to the mapping the table's calendarFeed already gives
```

### Behaviour

- **Fetch.** `url` is read once per run through the same outbound-request guard (the private-network refusals included), `withFetchTimeout` timeout and size cap as `http/get`; a `webcal://` address is read as `https://`. A non-2xx answer, a body that is not an iCalendar `VCALENDAR`, or a feed of more than 5 000 events fails the step with a message naming the reason, and no row is written — a feed over the limit is refused whole, never imported in part.
- **Match.** Each `VEVENT` is matched on its `UID` against `matchField`. A row holding that `UID` is updated; otherwise a row is created with it. An event without a `UID` is skipped. Two events with the same `UID` in one feed: the last one wins.
- **Unchanged rows stay untouched.** A matched row whose mapped values already equal the event's is not written, so its `updated_at` does not move and no record automation or webhook fires for it. A feed polled every few minutes therefore costs writes only for what changed.
- **Writes are record writes.** A created or changed row goes through the same record-write pipeline as the records API: the table's record automations and webhooks fire for it, and a cycle they form stops at the record-event depth limit like any other.
- **Never deletes.** An event that disappears from the feed leaves its row in place. A cancelled event (`STATUS:CANCELLED`) is skipped, unless `map` names a field for `status`: then it is imported with its status, so the app can tell it apart.
- **Mapping.** `map` names the field each event property is written to: `summary`, `description`, `location`, `start`, `end`, `url`, `status`. Without `map`, the table's own `calendarFeed` is read backwards (`title` ← summary, `description` ← description, `start` ← start, `end` ← end); with both, `map` adds to and overrides that mapping. A config whose step has neither is refused, as is one naming a table that does not exist, a `matchField` or mapped field the table does not have, or a mapped `start` or `end` that is not a `date` or a `datetime` field.
- **Times.** A UTC time (`…Z`) is stored as that instant. A time with `TZID` is converted from that IANA zone; a floating time (no zone) is read in the operator timezone (`SOVRIUM_TIMEZONE`, UTC when unset). An all-day event (`VALUE=DATE`) written to a `date` field keeps its days, and its `end` is the LAST day it covers — iCalendar's exclusive `DTEND` minus one day. Written to a `datetime` field, an all-day start is midnight UTC. An end given as `DURATION` is `DTSTART` plus the duration.
- **Repeating events.** An event with an `RRULE` is imported once, as its first occurrence; its other occurrences are not expanded. A changed single occurrence (an event with `RECURRENCE-ID`) is skipped.
- **Output.** `{ created, updated, unchanged, skipped, total }`, readable by the next steps.

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                            | Status |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-001        | A first run creates one row per event, with its UID, title, start, end and notes, and reports how many it created                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-002        | A re-run after the feed changed updates the moved event's row in place, creates the new event, and keeps the row of an event that left the feed                                      | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-003        | A re-run of an unchanged feed writes no row: every row keeps its last update time and the run reports them unchanged                                                                 | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-004        | Folded lines and escaped text are read back whole, a TZID time is stored as its UTC instant, and an all-day event is stored with its last day as its end                             | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-005        | A repeating event is imported once as its first occurrence, and a changed single occurrence, a cancelled event and an event without a UID are skipped                                | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-006        | Without a map, the target table's calendar feed decides which field each event property is written to, and a map adds a property to it, a mapped status bringing cancelled events in | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-007        | The config is refused when the step has no map and the table no calendar feed, and when its match field is not a field of the table                                                  | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-008        | A feed that answers an error status or a body that is not a calendar fails the step and writes no row                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-009        | With private addresses refused, a feed address on the loopback or the cloud metadata address fails the step before any request is sent                                               | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-010        | Rows the import creates start the record automations of their table, and a cycle those automations form stops at the record-event depth limit                                        | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-011        | A feed of more than 5 000 events fails the step, naming the limit, and writes nothing, not even the events that come first in the file                                               | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-012        | With private addresses refused, a feed address whose name resolves to the loopback fails the step before any request is sent                                                         | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-IMPORT-ICS-REGRESSION | Bookings made on an external booking page reach the app's meetings table and stay current through scheduled imports                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/calendar/import-ics.ts`
- **Index**: `src/domain/models/app/automations/actions/calendar/index.ts`
- **Reader**: `src/domain/kernel/format/icalendar.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/calendar-import-ics.ts` (writes through `record/batchUpsert`'s per-item road in `record-batch.ts`)
- **Mapping**: `src/domain/models/app/automations/actions/calendar/import-ics-service.ts`
- **Config check**: `src/domain/models/app/automations/actions/calendar/import-ics-validation.ts`
- **Egress**: `src/infrastructure/egress/guarded-fetch.ts`
- **E2E Spec**: `specs/automations/actions/calendar/import-ics.spec.ts`
- **Decision**: DEC-688 (and its Amendment A) and DEC-689 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                                 | Title                                 | Spec Count            | Status   |
| ------------------------------------------ | ------------------------------------- | --------------------- | -------- |
| US-AUTOMATIONS-ACTIONS-CALENDAR-IMPORT-ICS | Import an iCalendar Feed Into a Table | 12                    | Complete |
| **Total**                                  |                                       | **12 + 1 regression** |          |
