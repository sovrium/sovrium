# Calendar Invites

> Build an `.ics` invite for one event, attach it to an email, and later update, repeat or cancel it.

Use when the person asks: "send a calendar invite when someone registers", "add the event to their calendar", "cancel the invite", "send a weekly office-hours invite", "remind them 15 minutes before".

## Operation

No operation ships for this yet: edit the config below.

## Config

`calendar/exportIcs` builds an `.ics` file for one event and returns `{ file, uid }`, which `email/send` attaches.

```yaml
tables:
  - name: registrations
    fields:
      - { id: 1, name: email, type: email }
      - { id: 2, name: event_title, type: single-line-text }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
automations:
  - name: send-invite
    trigger: { type: record, table: registrations, events: [create] }
    actions:
      - name: invite
        type: calendar
        operator: exportIcs
        props:
          title: '{{trigger.record.event_title}}'
          start: '{{trigger.record.starts_at}}'
          end: '{{trigger.record.ends_at}}'
          timezone: Europe/Paris
          alarms: [{ before: 15m }]
          # status: cancelled (with the same uid) removes the event
          # recurrence: FREQ=WEEKLY;BYDAY=FR, exdates: ['2026-12-25T13:00:00Z']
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

## Constraints

- The event carries its time zone, so it shows at 18:30 in Paris in December and April alike.
- Without `end`, a timed event lasts one hour. With `allDay: true`, `end` is the last day covered.
- A second invite for the same record updates the event instead of adding one. Each file sent later for an event replaces the one before.
- Set `status: cancelled` and send the file again with the same `uid`: the calendar removes the event.
- In a run no record started (a webhook, a schedule), give `uid` (such as `office-hours@example.com`); a missing `uid` there fails the step.
- `recurrence` is an iCalendar rule. `exdates` lists the occurrences that do not take place, on the event's own clock.
- Each `alarms` entry shows the title that long before the start.
- The file is temporary, swept like any temporary automation file.

## Constraints on refusals

- An end before the start, or an unknown time zone, fails the step, and nothing is sent.
- A `status` other than `confirmed`, `tentative` or `cancelled` fails the step. Use one of the three.
- A rule the engine cannot read is refused by `sovrium validate`. Check it against the iCalendar `RRULE` grammar.
- An `exdates` value that is not a date fails the step, naming the value.
- `exdates` without `recurrence` is refused. Add the rule or remove the dates.

## Prove it live

Add a registration with your own address: the email arrives with an `.ics` attachment, and opening it adds the event at the right local time.
