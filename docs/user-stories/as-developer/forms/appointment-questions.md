# Appointment Questions

> **Feature Area**: Forms - Question Types
> **Schema**: `src/domain/models/app/forms/fields/appointment.ts` (`AppointmentFieldSchema`, `AppointmentBindSchema`, `AppointmentWeeklyHoursSchema`, `AppointmentDateOverrideSchema`, `AppointmentManageSchema`), `src/domain/models/api/forms/forms.ts` (`bookingSlotsQuerySchema`, `bookingSlotsResponseSchema`, `bookingAnswerSchema`, `bookingRescheduleRequestSchema`, `bookingManageResponseSchema`, `bookingSlotTakenSchema`: the booking routes' wire contracts)
> **Decision**: DEC-1550.

---

## US-FORMS-APPOINTMENT-QUESTIONS: A Form Books a Time Slot from the Host's Availability, with a Private Link to Cancel or Move It

**As a** developer,
**I want to** add an appointment question to a form, declaring the host's weekly hours, days off, slot length, buffers, notice and horizon in the host's time zone,
**so that** a visitor picks a free time in her own zone, exactly one visitor gets the last place, and she can cancel or move her booking from the link her confirmation carries, as Calendly, Cal.com, Fillout Scheduling and Jotform's appointment element do, inside the app and its own database.

### Behaviour

```yaml
tables:
  - id: 1
    name: bookings
    fields:
      - { id: 1, name: visitor_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: starts_at, type: datetime }
      - { id: 4, name: ends_at, type: datetime }
      - { id: 5, name: seat, type: integer }
      - { id: 6, name: status, type: single-select, options: [confirmed, cancelled] }
      - { id: 7, name: visitor_timezone, type: single-line-text }
    unique:
      - fields: [starts_at, seat]
    calendarFeed: { start: starts_at, end: ends_at, title: visitor_name }
forms:
  - id: 1
    name: consultation
    title: Book a consultation
    submitTo: { table: bookings }
    fields:
      - { kind: table-field, column: visitor_name, label: Your name, required: true }
      - { kind: table-field, column: email, label: Email, required: true }
      - kind: appointment
        name: slot
        label: Appointment
        bind:
          { start: starts_at, end: ends_at, seat: seat, status: status, timezone: visitor_timezone }
        email: email
        timezone: Europe/Paris
        duration: 30m
        bufferAfter: 15m
        weeklyHours:
          monday: [{ from: '09:00', to: '12:00' }, { from: '14:00', to: '17:00' }]
        dateOverrides:
          - { date: '2026-12-25', hours: [] }
        manage: { cancel: true, reschedule: true, until: 2h }
```

**Slots.** An appointment question offers slots laid end to end inside each stretch of the host's weekly hours, or of a date's override, which replaces its weekday (an empty list closes the date). Slots start `bufferBefore` after a stretch opens and every `interval` after that (by default the slot plus both buffers), and a slot is kept while it and its buffer after end inside the stretch. Times are wall-clock times in the host's `timezone`: on the night the clocks go back a stretch holds its real hours, so two slots read 02:30, told apart by their offsets; on the night they go forward no slot starts in the skipped hour, and a stretch opening inside it opens one hour later. A slot is offered from `minimumNotice` after now (default 4 hours) to before `horizon` ahead (default 60 days), while one of its `capacity` places (default 1) is free. A row an operator writes off the grid is honoured too.

**Booking.** The visitor picks a day in a month grid and a time in her own zone, which she can change; the form's other questions are asked beside it. Confirming writes one row of the form's table: the slot's start and end, a seat from 1 to `capacity`, the status `confirmed` and her zone. The table's unique index over the start and the seat decides a race: of several visitors asking for the last place at once, exactly one is booked and the others read « This time was just booked. Choose another one. », the same words a start that is not offered gets. The form ends on « You are booked for Monday 26 October 2026 at 04:00. » with « Manage this booking ». A booking refused by the form's anti-spam takes no place.

**The confirmation** goes to the address of the question `email` names, in the visitor's language, as « vous » in French: when, how long and in which zone, the private link, and `booking.ics`, the event in UTC. It holds nothing the visitor typed, and the event never holds the link.

**The private link** (`/forms/{name}/booking/{token}`) opens « Your booking », where the visitor cancels (the row becomes `cancelled`, its seat is emptied and the time is offered again) or chooses another time (the same row moves, the old link stops working and a new one is sent). A booking moves at most five times. The link works until the start, or `manage.until` before it, and an unknown, used, expired or switched-off link gets the same « This link no longer works. » page and the same 404. Deleting the row, to the trash or for good, frees its place and ends its link.

**Limits** from one address, per form: 60 slot reads a minute, 5 bookings an hour, 20 requests a minute on the private links, each answered 429 with `Retry-After`. At most 7 mails per booking and 10 booking mails to one address per form in 24 hours.

**Without JavaScript** the page lists the next free slots, at most 100, as radio buttons grouped by date in the host's zone. Moving a booking from its link needs JavaScript. A link keeps cancelling and moving its booking after the form has closed or reached its cap, and a cancel or a move sent from another site is refused like a dead link.

**Languages.** The picker, the booking pages and the mails are written in English and French; on a page in another of the form's languages they read in English, the form's own words around them staying translated.

**Refused when the config is read** (`sovrium validate` and `start` alike), among the sentences of DEC-1550 point 3:

- « Form '{form}': appointment question '{name}' needs '{table}' to declare unique: [{ fields: [{start}, {seat}] }], so that one place is never given twice »
- « Form '{form}': appointment question '{name}' binds seat to '{column}', a {type} field; seat needs an integer field »
- « Form '{form}': appointment question '{name}' sends its confirmation to '{email}', which is not a required email question of this form »
- « Form '{form}': appointment question '{name}' sets interval {interval}, shorter than its duration and buffers ({total}), so slots would overlap »

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                        | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-APPOINTMENT-001        | A form with an appointment question is accepted, and its page draws a group named by the label holding Choose a date, a month grid and the zone the times are shown in                                                                                                                           | ✅     |
| APP-FORMS-APPOINTMENT-002        | An appointment question without a unique index over its start and seat, bound to a field of the wrong type, sending to a question that is not an email, or with an interval shorter than its slot, is refused when the config is read, naming the form and the question                          | ✅     |
| APP-FORMS-APPOINTMENT-003        | The slots route lays slots end to end inside each stretch of the host’s weekly hours, a slot plus its buffer every interval, replaces a weekday by its override, closes an overridden date, and refuses a malformed window with 400                                                              | ✅     |
| APP-FORMS-APPOINTMENT-004        | No slot is offered sooner than the minimum notice or past the horizon, a start at the horizon itself included                                                                                                                                                                                    | ✅     |
| APP-FORMS-APPOINTMENT-005        | A visitor in another time zone is answered the same instants with her own dates, times and offsets, a slot crossing her midnight lands on her next date, and an unknown zone is answered in the host’s                                                                                           | ✅     |
| APP-FORMS-APPOINTMENT-006        | On the night the clocks go back a stretch holds its real hours, two slots reading alike told apart by their offsets; on the night they go forward no slot starts in the skipped hour, and a stretch starting inside it starts one hour later                                                     | ✅     |
| APP-FORMS-APPOINTMENT-007        | A visitor picks a day and a time in her own zone, confirms, and the row is written with the slot’s start and end in UTC, seat 1, confirmed and her zone; the ending says when and links to the booking, and the slot is no longer offered                                                        | ✅     |
| APP-FORMS-APPOINTMENT-008        | The confirmation mail says when in the visitor’s zone, carries the private link and a booking.ics holding the slot in UTC with a stable UID, and holds neither the link nor an attendee inside the event, nor anything the visitor typed                                                         | ✅     |
| APP-FORMS-APPOINTMENT-009        | Of five visitors booking the last place at once exactly one is booked and four get the slot-taken refusal; a slot of two places takes two of three; on PostgreSQL and on SQLite                                                                                                                  | ✅     |
| APP-FORMS-APPOINTMENT-010        | A start off the grid, inside the notice, past the horizon, on a closed date or overlapping a row an operator wrote is refused with the slot-taken words, and nothing is written                                                                                                                  | ✅     |
| APP-FORMS-APPOINTMENT-011        | From the private link the visitor cancels after confirming, the row becomes cancelled with its seat emptied, the slot is offered again, the cancellation is mailed with a CANCEL event, the activity log names the booking, and the link then answers 404                                        | ✅     |
| APP-FORMS-APPOINTMENT-012        | From the private link the visitor moves the booking to another free time; the same row moves, the old link dies and a new one is mailed, the event keeps its UID with SEQUENCE 1; a move to a taken time changes nothing, and a sixth move is refused                                            | ✅     |
| APP-FORMS-APPOINTMENT-013        | An unknown, malformed, spent or expired link, a link whose action the form switched off, and a link on a form that does not exist all get the same 404, on the page and on the API; a working page is never cached, indexed or framed and sends no referrer                                      | ✅     |
| APP-FORMS-APPOINTMENT-014        | From one address, the 61st slots read in a minute, the 21st private-link request in a minute and the 6th booking in an hour are answered 429 with Retry-After, the 6th booking writing nothing, while another form still answers                                                                 | ✅     |
| APP-FORMS-APPOINTMENT-015        | The slots answer lists free slots only, by their five times, so a full slot is left out without a mark and nothing says who booked or how many places remain                                                                                                                                     | ✅     |
| APP-FORMS-APPOINTMENT-016        | A booking that trips the honeypot is refused with the forms’ generic 400, takes no place, writes no row and sends no mail                                                                                                                                                                        | ✅     |
| APP-FORMS-APPOINTMENT-017        | Deleting a booking for good frees its place and kills its link, leaving no link row behind; moving it to the trash frees the place and kills the link too                                                                                                                                        | ✅     |
| APP-FORMS-APPOINTMENT-018        | At 375 pixels the picker scrolls nothing sideways, its month grid fits inside the 16-pixel gutters, each day is at least 40 by 40 pixels and each time is a full-width row at least 44 pixels tall                                                                                               | ✅     |
| APP-FORMS-APPOINTMENT-019        | With the keyboard alone a visitor moves through the days with the arrow keys, picks one with Enter, moves through its times as a radio group, hears the pick announced, and is told to choose a time when she confirms without one                                                               | ✅     |
| APP-FORMS-APPOINTMENT-020        | In dark mode a time and the picked time read at 4.5:1 or more on their fill, an unavailable day at 3:1 or more, and the focus ring stands out at 3:1 or more                                                                                                                                     | ✅     |
| APP-FORMS-APPOINTMENT-021        | Without JavaScript the page lists the next free slots as radio buttons grouped by date in the host’s zone, at most 100, and the native post books the one picked                                                                                                                                 | ✅     |
| APP-FORMS-APPOINTMENT-022        | On a French page the picker, the ending and the confirmation mail read in French, addressing the visitor as vous, and the event’s description too                                                                                                                                                | ✅     |
| APP-FORMS-APPOINTMENT-023        | When three visitors race for a slot of two places, the table’s record-create automation runs once per booking kept and the activity log holds one create per booking kept, none for the attempt that lost                                                                                        | ✅     |
| APP-FORMS-APPOINTMENT-024        | When the time she picked is taken before she confirms, the page keeps her answers, says This time was just booked once, above the picker with the focus on it and with no second notice, and offers the times again without the one taken                                                        | ✅     |
| APP-FORMS-APPOINTMENT-025        | Of eight moves sent at once with one private link exactly one is made and seven get the dead-link 404, leaving one live link, one moved mail and one move counted toward the cap                                                                                                                 | ✅     |
| APP-FORMS-APPOINTMENT-026        | Of eight cancels sent at once with one private link exactly one is made and seven get the dead-link 404, leaving no live link and one cancellation mail                                                                                                                                          | ✅     |
| APP-FORMS-APPOINTMENT-027        | When a cancel and a move of one booking are sent at once, one is made and the other gets 404, a cancelled row never keeps a seat, and every time the slots route offers can be booked                                                                                                            | ✅     |
| APP-FORMS-APPOINTMENT-028        | A question or a mapping on a column the appointment question writes, and an appointment question beside editAfterSubmit, are refused when the config is read; a submission carrying a bound column stores the slot’s own values and its answer shows the slot’s times without a seat or a status | ✅     |
| APP-FORMS-APPOINTMENT-029        | After a move from the page the page is on the new private link, its cancel works, and the old link answers 404                                                                                                                                                                                   | ✅     |
| APP-FORMS-APPOINTMENT-030        | When no time is free in the next three months the form’s page says so, with and without script, and still lets the visitor look further ahead                                                                                                                                                    | ✅     |
| APP-FORMS-APPOINTMENT-031        | A window of 31 dates of five-minute slots all day answers all 8,928 of them, its last date included                                                                                                                                                                                              | ✅     |
| APP-FORMS-APPOINTMENT-032        | A cancel or a move sent from another site is refused with the dead-link 404 and changes nothing, while the same request from the app’s own pages is made                                                                                                                                         | ✅     |
| APP-FORMS-APPOINTMENT-033        | Once the form has closed or reached its cap, its private links still cancel and move, a move taking only a time the rules still offer, while the form takes no new booking                                                                                                                       | ✅     |
| APP-FORMS-APPOINTMENT-034        | The event of every booking mail names the app as its organizer, and a cancellation raises the event’s sequence                                                                                                                                                                                   | ✅     |
| APP-FORMS-APPOINTMENT-035        | Deleting a booking for good also deletes the form submission that made it, so the visitor’s answers are kept nowhere                                                                                                                                                                             | ✅     |
| APP-FORMS-APPOINTMENT-036        | In a slot of two places a move takes the free place beside a booking already there, a move into a full slot gets the slot-taken words, and of two moves racing for its last place one is made and the other gets those words                                                                     | ✅     |
| APP-FORMS-APPOINTMENT-037        | Of two moves racing for a free one-place slot one is made and the other gets the slot-taken words; when two bookings swap their times at once each move is made or gets those words, never a server error, and afterwards every booking’s link still opens it                                    | ✅     |
| APP-FORMS-APPOINTMENT-038        | No answer a visitor receives says which place of a slot she holds: the booking’s record echoes her answers and the slot’s times only, and neither the booking page nor the event names a seat                                                                                                    | ✅     |
| APP-FORMS-APPOINTMENT-039        | When a signed-in visitor erases her account, the bookings she made are deleted for good and their links stop working, even on a table that records no author                                                                                                                                     | ✅     |
| APP-FORMS-APPOINTMENT-040        | When a signed-in visitor erases her account, every booking she made goes with it, live, moved, cancelled or already started, with its link and its submission, while another visitor’s booking of the same slot and a booking made signed out with her address stay                              | ✅     |
| APP-FORMS-APPOINTMENT-041        | In light mode an unavailable day’s number, drawn through the opacity of every element around it, reads at 3:1 or more, and a time and the picked time at 4.5:1 or more on their fill                                                                                                             | ✅     |
| APP-FORMS-APPOINTMENT-042        | The month grid marks the server’s today, not the first free day, on the form’s page and on the booking page when she chooses another time                                                                                                                                                        | ✅     |
| APP-FORMS-APPOINTMENT-043        | A month with no free time says so and offers Go to the next free day, which shows the month of the next free day with that day’s times                                                                                                                                                           | ✅     |
| APP-FORMS-APPOINTMENT-044        | When the server refuses a booking sent without a time, the page says so on the question in its own language and draws no second, generic notice                                                                                                                                                  | ✅     |
| APP-FORMS-APPOINTMENT-045        | A dead link’s page also says how to book again, in the same words whatever the cause, still naming no form                                                                                                                                                                                       | ✅     |
| APP-FORMS-APPOINTMENT-046        | An appointment whose end is bound to `deleted_at` declared as a datetime is refused at start, naming the form, the field and to write a date field of the author's own; ending on such a field, it is booked and its end stored                                                                  | ✅     |
| APP-FORMS-APPOINTMENT-047        | When a booking form was moved to another table, erasing an account deletes the booking she made in the former table, and another visitor’s booking stays in each                                                                                                                                 | ✅     |
| APP-FORMS-APPOINTMENT-REGRESSION | A visitor books a consultation in her own zone, the last place goes to one visitor only, and she moves then cancels it from her private link                                                                                                                                                     | ✅     |

### Inspiration

Calendly's and Cal.com's event types (weekly availability in the host's zone, date-specific hours, buffers before and after, minimum scheduling notice, a rolling date range, a limit of invitees per slot, times shown in the invitee's zone, cancel and reschedule links in the confirmation), Fillout Scheduling's booking page inside a form, Typeform's scheduling question and Jotform's appointment element. Sovrium keeps the bookings in the app's own table, settles the last place with a database index, and reads no outside calendar.

### Out of Scope

- Reminders before the start, and per-form wording of the booking mails.
- Round robin, collective and group event types, meeting links and routing.
- Busy times read from the host's other calendars ([appointment-busy-times.md](./appointment-busy-times.md)), and limits per day or week.
- Starts that overlap, such as a 60-minute slot offered every 15 minutes.
- Payment for a booking.
- The picker's, the booking pages' and the mails' words in the forty other languages the form's words ship in.
- Moving a booking without JavaScript.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/appointment.ts`; the wire contracts in `src/domain/models/api/forms/forms.ts`
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`
- **Routes**: beside `src/presentation/api/forms/routes.ts`, with the form's access gate (`src/presentation/api/forms/access-gate.ts`); the private link mirrors `src/presentation/api/forms/submission-link-tokens.ts`
- **Renderer**: `src/presentation/render/forms/form-field-resolver.ts`; the picker is a lazy island on the shadcn calendar anatomy
- **Decision**: [DEC-1550](../../decisions.md)
- **E2E Spec**: `specs/forms/appointment-questions.spec.ts`

- **Related**: [question-types.md](./question-types.md), [date-time-questions.md](./date-time-questions.md), [edit-after-submit.md](./edit-after-submit.md)

---

## Coverage Summary

| User Story                     | Title                                                                                           | Spec Count | Status   |
| ------------------------------ | ----------------------------------------------------------------------------------------------- | ---------- | -------- |
| US-FORMS-APPOINTMENT-QUESTIONS | A Form Books a Time Slot from the Host's Availability, with a Private Link to Cancel or Move It | 45         | Complete |
| **Total**                      |                                                                                                 | **45**     |          |
