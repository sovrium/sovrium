# Appointments

> A form question that books a time from your availability, with a private link to cancel or move it.

Use when the person asks: "let clients book a 30-minute consultation", "only on Monday mornings and afternoons", "closed on Christmas", "clients should be able to move their booking".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: bookings
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: starts_at, type: datetime }
      - { id: 3, name: ends_at, type: datetime }
      - { id: 4, name: seat, type: integer }
      - { id: 5, name: status, type: single-select, options: [confirmed, cancelled] }
    unique: [{ fields: [starts_at, seat] }] # exactly one visitor takes the last place
forms:
  - id: 1
    name: consultation
    title: Book a consultation
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: appointment
        name: slot
        label: Choose a time
        bind: { start: starts_at, end: ends_at, seat: seat, status: status }
        email: email # where the confirmation and its .ics go
        timezone: Europe/Paris
        duration: 30m
        bufferAfter: 15m
        weeklyHours: { monday: [{ from: '09:00', to: '12:00' }, { from: '14:00', to: '17:00' }] }
        dateOverrides: [{ date: '2026-12-25', hours: [] }] # closed
        manage: { cancel: true, reschedule: true, until: 2h }
```

<!-- sovrium:options AppointmentFieldSchema -->

## Constraints

- The visitor picks in her own time zone. Her confirmation carries a `.ics` file and the private link, valid until the start or `manage.until` before it.
- Defaults: `minimumNotice` 4 hours, `horizon` 60 days, `capacity` one visitor a slot.
- Refused: a table without `unique: [{ fields: [<start>, <seat>] }]`; a question or `submitTo.mapping` writing a bound column; `editAfterSubmit` on the same form.
- Per address and form: 60 reads of free times a minute, 5 bookings an hour, 20 private-link requests a minute. Behind a proxy set `TRUSTED_PROXY_HOPS`, or everyone shares its allowance.
- A booking can be moved 5 times. A used, expired or unknown link shows "This link no longer works."
- Without JavaScript the next free times are listed as plain choices; moving needs JavaScript.
- Picker, booking pages and mails exist in English and French only; other languages read English.
- A row written by hand is honoured, but only bookings made through the form are protected from a race.
- Bookings hold personal data: give the table a `retention`. To erase one, delete its row for good (`?permanent=true`, or Delete permanently from the trash); its link stops working.
- Subscribe to the table's `calendarFeed` to see bookings in your calendar. Hide your busy times: **Appointment Busy Times**.

## Prove it live

Book Monday 09:00 on `/forms/consultation`: a `bookings` row is confirmed and 09:00 is no longer offered.
