# Appointment Busy Times

> **Feature Area**: Forms - Question Types
> **Schema**: `src/domain/models/app/forms/fields/appointment-busy-times.ts` (`AppointmentBusyTimesSchema`, `AppointmentBusySourceSchema`), the `busyTimes` key of `src/domain/models/app/forms/fields/appointment.ts`, `src/domain/models/api/forms/forms.ts` (`bookingTimesUnavailableSchema`: the slots and booking routes' answer when a calendar cannot be read)
> **Decision**: DEC-1555. Parent story: [appointment-questions.md](./appointment-questions.md), whose 45 criteria leave no room for these.

---

## US-FORMS-APPOINTMENT-BUSY-TIMES: An Appointment Question Hides the Times the Host Is Busy in Her Own Calendars

**As a** developer,
**I want to** name the host's own calendars on an appointment question by their private iCal feed addresses, kept in environment variables,
**so that** a visitor is never offered a time the host already gave to someone else in her work or personal calendar, as Typeform's Google Calendar question and Fillout Scheduling check her calendars for conflicts, while the addresses and the events themselves never leave the server.

### Behaviour

```yaml
env:
  - { key: HOST_WORK_CALENDAR, description: Secret iCal address of the work calendar }
  - { key: HOST_PERSONAL_CALENDAR, description: Secret iCal address of the personal calendar }
forms:
  - id: 1
    name: consultation
    title: Book a fitting
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: visitor_name, label: Your name, required: true }
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: appointment
        name: slot
        label: Appointment
        bind: { start: starts_at, end: ends_at, seat: seat, status: status }
        email: email
        timezone: Europe/Paris
        duration: 30m
        bufferAfter: 15m
        weeklyHours:
          monday: [{ from: '09:00', to: '12:00' }, { from: '14:00', to: '17:00' }]
        busyTimes:
          sources:
            - { name: work, url: $env.HOST_WORK_CALENDAR }
            - { name: personal, url: $env.HOST_PERSONAL_CALENDAR }
          whenUnavailable: close
```

**Calendars.** `busyTimes.sources` names one to five calendars, each by a short `name` and a `url` written as exactly one `$env.NAME` reference to a variable declared under `env`: a calendar's feed address is a key to it, so it is never written in the config. Google Calendar's « Secret address in iCal format », an Outlook calendar published with « Can view when I'm busy », and the subscription link of iCloud, Proton, Fastmail or Nextcloud all work.

**What hides a slot.** A slot is not offered when its span with its buffers overlaps a busy time of any calendar. An event is busy unless it is cancelled or shown as free; tentative and out-of-office events are busy, and an event the host declined still counts unless her calendar shows it as free. An all-day event closes each of its dates from midnight to midnight in the host's zone, only when it is shown as busy. A free/busy component's busy periods count; its free periods do not. An event ending exactly when a slot starts, or starting exactly when its buffer ends, hides nothing. Times written in another zone or in UTC are read as such, by the zone's IANA name or an alias the runtime accepts; a floating time, or a zone name that is not one, is read in the host's zone. A Windows zone name such as « Eastern Standard Time », which Outlook writes, is not a zone: an Outlook feed that writes one for an event in another zone than the host's shows that event's busy time at the wrong hour. Publish that calendar from a client that writes IANA zone names, or set the question's `timezone` to the calendar's zone.

**Repeating events** are read daily, weekly, monthly or yearly, with their intervals, counts, end dates, weekdays, days of the month and months, at their own wall-clock time across a change of the clocks; a date excluded is free, an occurrence moved elsewhere hides only its new time, and a cancelled occurrence is free. A position within the period is read too, as Outlook writes « the last weekday of the month ». A rule repeating by the hour, the minute or the second, by day of the year, by week number or by hour of the day, a rule with an interval of zero or less or an ordinal out of range, a rule whose lists are longer than their distinct values allow, and a series that would generate more than 20,000 candidate dates in the window are read once, at their first occurrence, and the server's log counts them.

**Freshness.** Each calendar is read on the server, once at start, then again in the background once five minutes have passed (the period is the engine's, not the config's), one read at a time, and again when a visitor confirms a time, so a time the host fills in her calendar after the visitor saw it is refused with « This time was just booked. Choose another one. » and nothing is written. Visitors reading the free times cause no read; two confirmations within ten seconds share one. A reload starts with no copy: the first visitor after it waits for the read the reload started, and a confirmation arriving during a read waits for that read.

**When a calendar cannot be read** (it times out after five seconds, cannot be reached, answers an error, answers something that is not a calendar, or is larger than its bounds) and no copy of it from the last 24 hours is kept: with `whenUnavailable: close` (the default) the form offers no time, its picker says « The free times could not be loaded. » with « Try again », the page without script says the same sentence instead of its choices, and a booking or a move is refused with a 503 and writes nothing; with `open`, that calendar's busy times are ignored. A cancel always works. The server's log names the form, the question, the calendar's name and the reason, never the address.

**Bounds.** A calendar is read up to 5 MiB and 250,000 lines; at most 20,000 events, and at most 50,000 busy times once its repeating events are expanded over the window from yesterday to the horizon, at most 250,000 dates and times read, and at most 200,000 candidate dates generated while expanding repeating events. Past any of them it cannot be read. Reading a calendar never stops the server answering others. A line longer than 16,384 characters, an event nested inside another component and an event whose times cannot be read are skipped; the rest is read.

**Nothing leaves the server.** The addresses never reach a page, an answer, a mail, a booking's event or a log line, and of the host's events only when they start and end is kept, in memory: no title, place, guest or note. A time hidden by a busy event is left out of the free times like a full one, and a booking of it gets the same refusal.

**Refused when the config is read** (`sovrium validate`, `start` and a reload alike):

- « Form '{form}': appointment question '{name}' writes the address of busy source '{source}' in the config; put it in an environment variable declared under env and write $env.NAME, since a calendar's feed address is a secret »
- « Form '{form}': appointment question '{name}' reads busy source '{source}' from $env.{KEY}, which env does not declare »
- « Form '{form}': appointment question '{name}' names two busy sources '{source}' »

**Refused at start and at a reload**, never naming the address:

- « Form '{form}': appointment question '{name}' reads busy source '{source}' from {KEY}, which is empty »
- « Form '{form}': appointment question '{name}' reads busy source '{source}' from {KEY}, an address that is not allowed ({reason}); use the https address your calendar gives for its secret or public iCal feed », the reason one of: not an address; not http, https or webcal; a private network address; this machine; a link-local address; it carries a user name or password.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                                | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-APPOINTMENT-BUSY-001        | An event of the host’s calendar hides every slot it overlaps with its buffers, an event ending at a slot’s start or starting where its buffer ends hides nothing, and a booking of a busy time gets the slot-taken words                 | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-002        | With two calendars each one’s events hide their times, a busy period of a free/busy component hides its times and a free period hides nothing                                                                                            | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-003        | A cancelled event and one shown as free hide nothing, while a tentative event and an out-of-office one hide their times                                                                                                                  | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-004        | A busy all-day event closes each of its dates in the host’s zone, its end date excluded, and an all-day event shown as free closes nothing                                                                                               | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-005        | A weekly event hides each occurrence at its own wall-clock time across a change of the clocks, until its count ends, while a date it excludes, an occurrence moved elsewhere and a cancelled occurrence free their times                 | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-006        | An event written in another time zone, one in UTC and one with a floating time each hide the slots they overlap in the host’s zone, the floating one read in the host’s zone                                                             | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-007        | When a calendar cannot be read the form offers no time and says the free times could not be loaded, with and without script, a booking is refused and nothing is written; with whenUnavailable open the times are offered from the rules | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-008        | A calendar that takes longer than five seconds to answer is given up, so the form offers no time rather than waiting for it                                                                                                              | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-009        | A calendar answering a web page, a JSON document or a text with no calendar in it cannot be read, while a calendar with one unreadable event among good ones is read without it                                                          | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-010        | A calendar larger than 5 MiB, one holding more than 20,000 events and one whose repeating events expand past 50,000 busy times cannot be read, and another form keeps answering                                                          | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-011        | A time the visitor saw free and the host then filled in her calendar is refused with the slot-taken words when she confirms, nothing is written, and the times read again leave it out                                                   | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-012        | Thirty visitors reading the free times within the refresh period cause no new read of the host’s calendars, and two bookings ten seconds apart or less cause one read of each                                                            | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-013        | A start is refused when a calendar’s variable holds a private, local, link-local or non-web address, or nothing, naming the form, the question, the calendar and the variable but never the address                                      | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-014        | A calendar address written in the config, a variable env does not declare and two calendars of one name are refused when the config is read                                                                                              | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-015        | No page, answer, booking event, refusal or line the server prints holds a calendar’s address or anything of the host’s events but when they are                                                                                          | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-016        | When a calendar cannot be read a move of a booking is refused with the same words and changes nothing, while its link still opens the booking and cancels it                                                                             | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-017        | When the bookings cannot be read the slots route answers the server error it is and logs it, never the words of a calendar that cannot be read, whether or not the question reads calendars                                              | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-018        | While the server reads a legal calendar of 20,000 events written in local times, it keeps answering other requests within a second, and the calendar’s busy times then hide their slots                                                  | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-019        | A monthly event on the last weekday of each month, written as Outlook writes it, hides each of its occurrences and no other day                                                                                                          | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-020        | An event whose time zone is written with its Windows name, as Outlook writes it, is read in the host’s zone, like any name that is not a time zone                                                                                       | ✅     |
| APP-FORMS-APPOINTMENT-BUSY-REGRESSION | A host’s two calendars hide the times she is busy, the form refuses to guess when a calendar cannot be read, and her calendars’ addresses and events never reach a visitor                                                               | ✅     |

### Inspiration

Typeform's Google Calendar scheduler question, which reads the host's free/busy times; Fillout Scheduling's conflict check across several Google and Outlook calendars; Calendly's rules for which events block a time (busy blocks, free does not, tentative and out of office count, a busy all-day event closes the day). Sovrium reads the open iCalendar feed every one of those calendars publishes, on the server, and keeps only when the host is busy.

### Out of Scope

- Limits on bookings per day or per week.
- CalDAV free-busy queries with a user name and an app password.
- A calendar provider's own free/busy API through a connection, and every calendar connector.
- Writing a booking into the host's calendar: the bookings table's `calendarFeed` and the confirmation's `.ics` already put it there.
- Reading which attendee declined an event, `VTIMEZONE` rules, and Windows time zone names.
- A console page for the calendars.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/appointment-busy-times.ts`; the wire contract in `src/domain/models/api/forms/forms.ts`
- **Reader**: beside `src/domain/kernel/format/icalendar-reader.ts`, which `calendar/importIcs` uses
- **Fetching**: `OutboundHttp.guardedFetch` (`src/application/ports/services/outbound-http.ts`), as `src/application/use-cases/automations/action-handlers/calendar-import-ics.ts` calls it
- **Slots**: `src/domain/models/app/forms/form-appointment-slot-service.ts` and `src/application/use-cases/forms/booking-slots-program.ts`
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`
- **Decision**: [DEC-1555](../../decisions.md)
- **E2E Spec**: `specs/forms/appointment-busy-times.spec.ts`

- **Related**: [appointment-questions.md](./appointment-questions.md), [question-types.md](./question-types.md)

---

## Coverage Summary

| User Story                      | Title                                                                         | Spec Count | Status   |
| ------------------------------- | ----------------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-APPOINTMENT-BUSY-TIMES | An Appointment Question Hides the Times the Host Is Busy in Her Own Calendars | 20         | Complete |
| **Total**                       |                                                                               | **20**     |          |
