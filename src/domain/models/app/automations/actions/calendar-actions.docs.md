# Calendar Actions

> Pull the events of an external iCalendar feed into a table, matched on each event's UID and kept current on a schedule, or build an `.ics` invite for one event and attach it to an email.

`calendar/importIcs` reads an iCalendar (`.ics`) feed, such as a shared Google calendar's secret address, and writes one row per event. Run it from a `cron` trigger to keep the table in step.

```yaml
tables:
  - id: 1
    name: meetings
    fields:
      - { id: 1, name: ics_uid, type: single-line-text, unique: true }
      - { id: 2, name: title, type: single-line-text }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
      - { id: 5, name: room, type: single-line-text }
    calendarFeed: { start: starts_at, end: ends_at, title: title }
automations:
  - name: pull-bookings
    trigger: { type: cron, expression: '*/15 * * * *' }
    actions:
      - name: importBookings
        type: calendar
        operator: importIcs
        props:
          url: $env.BOOKINGS_ICS_URL
          table: meetings
          matchField: ics_uid
          map: { location: room }
```

<!-- sovrium:options CalendarImportIcsActionSchema -->

A row whose `matchField` holds the event's `UID` is updated; otherwise one is created. Unchanged rows are not written, and nothing is ever deleted. The output is `{ created, updated, unchanged, skipped, total }`.

`map` names the field for each of `summary`, `description`, `location`, `start`, `end`, `url` and `status`. Without it, the table's `calendarFeed` is used backwards.

:::details What is skipped or refused

- An event without a `UID`, or repeating a `UID`, is skipped. A cancelled event is skipped unless `map` names a `status` field.
- A repeating event is imported once, at its first occurrence; a moved single occurrence is skipped.
- A step with neither `map` nor a `calendarFeed` is refused at load.
- A feed answering an error, a body that is not a calendar, over 10 MiB, or over 5,000 events fails the step without writing. The fetch follows the `http/get` rules and a 15-second timeout; `webcal://` reads as `https://`.
- Times without a zone are read in `SOVRIUM_TIMEZONE`. An all-day event in `date` fields keeps its days.
- Changed rows start the table's record automations and webhooks.

:::

## Sending an invite for one event

`calendar/exportIcs` builds an `.ics` file for one event and returns `{ file, uid }`, which `email/send` attaches.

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

<!-- sovrium:options CalendarExportIcsActionSchema -->

The event carries its time zone, so it shows at 18:30 in Paris in December and April alike. Without `end`, a timed event lasts one hour. A second invite for the same record updates the event instead of adding one.

## Cancelling, repeating and reminding

Set `status: cancelled` and send the file again with the same `uid`: the calendar removes the event. Each file sent later for an event replaces the one before.

```yaml
automations:
  - name: send-office-hours
    trigger: { type: webhook, method: POST }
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
          recurrence: FREQ=WEEKLY;BYDAY=FR
          exdates: ['2026-12-25T13:00:00Z']
          alarms: [{ before: 15m }]
      - name: mail
        type: email
        operator: send
        props:
          to: '{{trigger.data.body.to}}'
          subject: Friday office hours
          body: '<p>Every Friday, from 14:00.</p>'
          attachments: ['{{steps.invite.file}}']
```

`recurrence` is an iCalendar rule. `exdates` lists the occurrences that do not take place, on the event's own clock. Each `alarms` entry shows the title that long before the start.

:::details When an invite fails

- An end before the start, an unknown time zone, or a missing `uid` in a run no record started fails the step, and nothing is sent.
- With `allDay: true`, `end` is the last day covered.
- A `status` other than `confirmed`, `tentative` or `cancelled` fails the step. Use one of the three.
- A rule the engine cannot read is refused by `sovrium validate`. Check it against the iCalendar `RRULE` grammar.
- An `exdates` value that is not a date fails the step, naming the value.
- `exdates` without `recurrence` is refused. Add the rule or remove the dates.
- The file is temporary, swept like any temporary automation file.

:::
