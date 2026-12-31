# Calendar Operator: exportIcs

> **Feature Area**: Automations - Calendar Action
> **Schema**: `src/domain/models/app/automations/actions/calendar/export-ics.ts`

## US-AUTOMATIONS-ACTIONS-CALENDAR-EXPORT-ICS: Build an Invite for One Event

**As a** developer,
**I want to** build an iCalendar (`.ics`) file for one event from inside an automation and attach it to an email,
**so that** a member who registers for an event receives an invite that adds it to their own calendar, without a hand-written RFC 5545 writer in a code step.

### Why the other mechanisms do not cover the need

| Existing mechanism                  | Why it does not send an invite                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].calendarFeed`             | Publishes a whole table as a feed a calendar app subscribes to; it cannot hand one member one event in an email.                       |
| `calendar/importIcs`                | The other direction: it reads a feed into a table.                                                                                     |
| `code/runTypescript` + `email/send` | Works, but every app writes its own iCalendar writer (text escaping, `TZID` and `VTIMEZONE`, the exclusive all-day end, line folding). |

### Comparable products

| Product              | How a single-event invite is produced                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **n8n**              | The `iCalendar` node creates an `.ics` binary from fields (title, start, end, all-day, location, description, UID), then any mail node attaches it. |
| **Zapier, Make**     | No native `.ics` builder; users go through a third-party "add to calendar" link service.                                                            |
| **Eventbrite, Luma** | The registration email carries an `.ics` attachment and calendar links, built by the platform.                                                      |

n8n's field set is the one adopted, with the file returned as a step output any later step can attach — so no key is added to `email/send`.

### Configuration

```yaml
automations:
  - name: send-invite
    trigger:
      type: record
      table: registrations
      events: [create]
    actions:
      - name: invite
        type: calendar
        operator: exportIcs
        props:
          title: '{{trigger.record.event_title}}'
          start: '{{trigger.record.starts_at}}'
          end: '{{trigger.record.ends_at}}'
          location: '{{trigger.record.venue}}'
          timezone: Europe/Paris
      - name: mail
        type: email
        operator: send
        props:
          to: '{{trigger.record.email}}'
          subject: 'You are registered: {{trigger.record.event_title}}'
          body: '<p>See you there. The invite is attached.</p>'
          attachments: ['{{steps.invite.file}}']
```

A weekly session with a skipped date and a reminder, and its cancellation:

```yaml
automations:
  - name: send-office-hours
    trigger:
      type: webhook
      method: POST
    actions:
      - name: invite
        type: calendar
        operator: exportIcs
        props:
          title: Friday office hours
          start: '2026-12-04T13:00:00Z'
          end: '2026-12-04T14:00:00Z'
          timezone: Europe/Paris
          uid: office-hours@example.com
          status: '{{trigger.data.body.status}}'
          recurrence: FREQ=WEEKLY;BYDAY=FR
          exdates: ['2026-12-25T13:00:00Z']
          alarms:
            - before: 15m
```

### Behaviour

- **One event per file.** The file holds one `VCALENDAR` with one `VEVENT`: `SUMMARY` from `title`, `DTSTART` from `start`, `DTEND` from `end`, `LOCATION`, `DESCRIPTION`, `UID`, and a `DTSTAMP` of the run's time.
- **Timed events carry their zone.** A date-time is written in `timezone` (an IANA zone; the operator timezone `SOVRIUM_TIMEZONE`, UTC when unset), as `DTSTART;TZID=<zone>:` with a matching `VTIMEZONE` block, so a calendar shows it at its wall-clock hour on both sides of a daylight-saving change: 17:30 UTC in December and 16:30 UTC in April are both 18:30 in Paris.
- **Defaults.** Without `end`, a timed event lasts one hour and an all-day event one day.
- **All-day events are dates.** With `allDay: true`, start and end are written as `VALUE=DATE`; `end` names the last day the event covers and the file carries the day after, as iCalendar's exclusive `DTEND` requires. This is `importIcs`'s reading, written backwards.
- **Text is escaped.** Commas, semicolons, backslashes and line breaks in any value are escaped as iCalendar text and long lines are folded, so a value from a record can never add a property or a block to the event.
- **A stable UID.** Without `uid`, the event's identifier is `<table>-<record id>@<host>`, from the record that started the run, so a second invite for the same record updates the event a calendar already holds. A run no record started must set `uid`; otherwise the step fails.
- **The file.** It is written as a temporary file (`tmp/automations/`, swept like every temporary automation file) named after the title, with the type `text/calendar`. The step returns `{ file, uid }`; `file` is what `email/send`'s `attachments` reads as `'{{steps.<name>.file}}'`.
- **Status.** `status` (`confirmed`, `tentative` or `cancelled`, a template read in any case) is written as `STATUS`. A cancelled event is sent as a cancellation (`METHOD:CANCEL`), which removes the event from a calendar that holds the same `UID`; every other file is `METHOD:PUBLISH`. Without `status` the file states none.
- **Sequence.** Every file carries a `SEQUENCE`: the whole seconds from 2000-01-01T00:00:00Z to its `DTSTAMP`. A file sent later for the same event always carries a higher one, so a calendar applies the latest, a cancellation included. There is no key for it (DEC-1706).
- **Repeating events.** `recurrence` is an `RRULE` value (`FREQ=WEEKLY;BYDAY=FR`) copied into the event; `exdates` lists the occurrences that do not take place, each written as an `EXDATE` on the start's clock. The time zone declares its clock changes from the year before the start to five years after it, or to the rule's end.
- **Reminders.** Each `alarms` entry (`before: 15m`, `2h`, `1d`) is a `VALARM` inside the event, with `ACTION:DISPLAY`, a `TRIGGER` that many minutes, hours or days before the start, and the title as its text.
- **Failures.** An end before the start, a time zone the engine does not know, an unreadable start or end, or a missing `uid` with no starting record fails the step with a message naming the reason, and no file is written.

### Acceptance Criteria

| Spec ID                                              | Criterion                                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-001        | A registration email carries an `.ics` invite holding the event, written in its time zone, with a UID derived from the record that started the run                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-002        | An event across a daylight-saving change keeps its wall-clock hour, an event without an end lasts one hour, and an all-day event is written as dates with the day after its last day as its end                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-003        | A value holding commas, semicolons or line breaks is escaped as iCalendar text and can never add a property to the event                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-004        | An end before the start, a time zone the engine does not know, or a run with no record and no uid fails the step, and no email is sent                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-005        | A cancelled event is sent as a cancellation (`METHOD:CANCEL`, `STATUS:CANCELLED`), a tentative one is marked tentative, an invite stating no status carries none, and each file carries a sequence that grows with the time it is written, so a later file for the same event supersedes an earlier one | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-006        | A repeating event carries its rule and its skipped dates on the clock of its time zone, and the time zone it declares covers the clock changes of the following year                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-007        | Each reminder becomes an alarm inside the event that shows its title the given time before it starts                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-008        | Validate names the prop of an unreadable status, repeat rule or reminder; a run whose status or skipped date resolves to something unreadable fails the step and sends nothing                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-CALENDAR-EXPORT-ICS-REGRESSION | A member registers and their email carries an invite their calendar opens at the right hour                                                                                                                                                                                                             | ✅     |

### Out of Scope

- **An "Add to calendar" button and a Google Calendar link on a page** — a page-side feature; this story builds the file an automation sends.
- **Attendees and organiser** (`ATTENDEE`, `ORGANIZER`, `METHOD:REQUEST`) — an invite a member adds to their own calendar needs none, and an `ORGANIZER` turns it into a meeting request some clients answer by email.
- **E-mail and audio reminders** — only display alarms are written.
- **Repeating table rows** and their expansion in feeds.
- **A new key on `email/send`** — its `attachments` already read a step's file.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/calendar/export-ics.ts`
- **Index**: `src/domain/models/app/automations/actions/calendar/index.ts`
- **Reader it mirrors**: `src/domain/kernel/format/icalendar.ts`
- **Temporary output road**: the `document/*` output road (`tmp/automations/`), read back by `email/send` through `src/application/use-cases/automations/action-handlers/document/file-ref.ts`
- **E2E Spec**: `specs/automations/actions/calendar/export-ics.spec.ts`
- **Decision**: DEC-875 and DEC-1706 in `docs/user-stories/decisions.md`

---

## Coverage Summary

| User Story                                 | Title                         | Spec Count | Status   |
| ------------------------------------------ | ----------------------------- | ---------- | -------- |
| US-AUTOMATIONS-ACTIONS-CALENDAR-EXPORT-ICS | Build an Invite for One Event | 8          | Complete |
| **Total**                                  |                               | **8**      |          |
