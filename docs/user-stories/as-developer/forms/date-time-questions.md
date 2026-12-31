# Time, Duration and Date-Range Questions

> **Feature Area**: Forms - Question Types
> **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`StandaloneInputTypeSchema`: `time`, `duration`, `date-range`), `src/domain/models/app/forms/fields/table-bound.ts` (`rangeEnd`)
> **Decision**: DEC-1524.

---

## US-FORMS-DATE-TIME-QUESTIONS: A Form Asks a Time of Day, a Duration or a Range of Dates

**As a** developer,
**I want to** ask a time of day, a duration in hours and minutes, or a start and an end date as one question,
**so that** an opening-hours survey, a timesheet or a booking request takes its answer in the shape the table stores, checked before it is stored.

### Behaviour

```yaml
tables:
  - name: stays
    fields:
      - { id: 1, name: guest_email, type: email, required: true }
      - { id: 2, name: arrival_time, type: time }
      - { id: 3, name: check_in, type: date, required: true }
      - { id: 4, name: check_out, type: date, required: true }
      - { id: 5, name: cleaning_time, type: duration }
forms:
  - id: 1
    name: stay-request
    title: Book a stay
    submitTo: { table: stays }
    fields:
      - { kind: table-field, column: guest_email, label: Email }
      - {
          kind: table-field,
          column: check_in,
          rangeEnd: check_out,
          label: Your stay,
          required: true,
        }
      - { kind: table-field, column: arrival_time, label: Arrival time }
      - { kind: table-field, column: cleaning_time, label: Cleaning time }
      - { kind: standalone, name: quiet_from, inputType: time, label: Quiet hours start }
```

- **A time** is a time control named by the label. A standalone question stores `HH:MM`; a `time` column receives it and reads back `HH:MM:SS`. Anything that is not a time from `00:00` to `23:59` is refused: « {label} must be a time such as 14:30 ».
- **A duration** is a group named by the label, holding « Hours » (0 to 9999) and « Minutes » (0 to 59). It is stored as the whole number of seconds: 1 h 30 min is `5400`, standalone or in a `duration` column. A client sending JSON sends the seconds, a whole number from 0 to 35,999,940 that is a multiple of 60; anything else is refused: « {label} must be a duration in hours and minutes ».
- **A date range** is a group named by the label, holding « Start » and « End » dates. A standalone question stores `{ start, end }`; a table field writes the start into `column` and the end into `rangeEnd`, in one write. One date alone is refused (« {label} must have a start date and an end date »), and so is an end before its start (« {label} must end on or after its start »).
- **Every road**: the page, a JSON client, a step of a multi-step form, a draft, an edit and a page posted without JavaScript check the same rules and refuse with the same sentences, in the page's language (French: « Heures », « Minutes », « Début », « Fin »).
- **On the review step and in the answer copy** a duration reads « 1 h 30 min » and a range « 2027-03-12 to 2027-03-15 ».
- **Conditions** compare a time as a time of day and a duration in seconds; a date range cannot be read by a condition, a calculation or a recall.
- **Accessibility**: each group is named by its label and each box by its own word; a refusal describes the group and marks its boxes invalid.
- **A value read from a record is saved unchanged when untouched** (DEC-1524 A1). A form filled from a record (`prefetch.record`, a `$record.` starting value, the edit link) shows a stored `08:15:00` as 08:15 and a stored `08:15:30` with its seconds; a table field bound to a `time` column accepts `HH:MM` and `HH:MM:SS` from any client, so a JSON client posting what the records API returned is accepted. A standalone time accepts `HH:MM` and `HH:MM:00`, stored `HH:MM`. A stored duration that is not whole minutes (`90`) is drawn 0 h 1 min and saved back as `90` while its boxes are untouched. A stored range fills both boxes.
- **Conditions read a clock for a time question only**: a text answer shaped `HH:MM` compares as text.
- **The account export** keeps a duration as its whole seconds and a range as `{ start, end }`.
- **A duration posted blank is no answer, default or not** (DEC-1524 A2). A respondent who empties both boxes of a duration that started from its config default stores nothing for it (a required one is refused); the default fills only a duration the post leaves out, as a JSON client that does not send it. Unit contract: `form-date-time-answer-service.test.ts` (both boxes blank fold to no answer) and the defaults of `submit-form-kept-pins.ts`, read only for a duration left out of the post.

**Refused when the config is read** (`sovrium validate` and `start` alike):

- « Form '{form}': field '{column}' sets rangeEnd, but '{column}' is not a date column of table '{table}' »
- « Form '{form}': field '{column}' sets rangeEnd '{end}', which is not a date column of table '{table}' »
- « Form '{form}': field '{column}' sets rangeEnd to its own column »
- « Form '{form}': field '{column}' sets rangeEnd '{end}', which another field of the form also asks »
- « Form '{form}': field '{field}' reads '{range}', a date range, which a condition, a calculation or a recall cannot read »
- « Form '{form}': question '{name}' is a date range, which submitTo.mapping cannot write into the one column '{column}'; ask it as a table field with rangeEnd » (DEC-1524 A1)

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                                                          | Status |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-TIME-001        | A standalone `time` question is a time control named by its label, 14:30 entered is stored `14:30`, and a client posting `9h` is refused with 400 and « Quiet hours start must be a time such as 14:30 », nothing stored                                           | ✅     |
| APP-FORMS-TIME-002        | A table field bound to a `time` column is a time control, and 08:15 entered is written into the column, read back `08:15:00`                                                                                                                                       | ✅     |
| APP-FORMS-TIME-003        | A duration is a group named by its label with « Hours » and « Minutes », 1 h 30 min is stored as 5400 in a `duration` column and in the ledger, and seconds that are not a multiple of 60 or are negative are refused, « Heures » and « Minutes » on a French page | ✅     |
| APP-FORMS-TIME-004        | A table field with `rangeEnd` is a group named by its label with « Start » and « End », writing the two dates into the two columns, and an end before the start is refused on the page and from the server, nothing stored                                         | ✅     |
| APP-FORMS-TIME-005        | A standalone `date-range` question stores `{ start, end }`, a client posting one date alone is refused with « … must have a start date and an end date », and a French page refuses it in French                                                                   | ✅     |
| APP-FORMS-TIME-006        | Without JavaScript the three questions are posted and stored, a refused post draws the page again with each part as posted, and the review step reads « 1 h 30 min » and « 2027-03-12 to 2027-03-15 »                                                              | ✅     |
| APP-FORMS-TIME-007        | `rangeEnd` on a column that is not a date, naming a column that is not a date, naming the field's own column or one another field asks, and a condition reading a date range are each refused when the config is read                                              | ✅     |
| APP-FORMS-TIME-008        | A guest's earlier stay filled from her record shows its arrival 08:15:00 as 08:15, both dates of its range and its 90-second cleaning time as 0 h 1 min, and sending it untouched stores 08:15:00, the two dates and 90                                            | ✅     |
| APP-FORMS-TIME-009        | A JSON client posting the arrival time as the records API reads it back (08:15:00, or 08:15:30) is accepted into the `time` column, a standalone time posted 22:00:00 is stored 22:00, and one posted 22:00:30 is refused by its label                             | ✅     |
| APP-FORMS-TIME-010        | A standalone `date-range` that `submitTo.mapping` writes into one column is refused when the config is read, naming the question and the column                                                                                                                    | ✅     |
| APP-FORMS-TIME-REGRESSION | A guest books a stay with its dates, arrival time and cleaning time                                                                                                                                                                                                | ✅     |

### Inspiration

Tally's time block, Google Forms' time question (a time of day or a duration) and Fillout's time picker and date range. Each stores what a spreadsheet stores; Sovrium writes it into the column the table already declares.

### Out of Scope

- A 12-hour clock drawn by the form (the browser's time control follows the respondent's locale).
- Seconds in a time question, and a range of two times.
- A range in a results summary.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/standalone.ts` (`StandaloneInputTypeSchema`), `src/domain/models/app/forms/fields/table-bound.ts` (`rangeEnd`)
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`, `form-date-range-validation.ts` beside it
- **Renderer**: `src/presentation/render/forms/form-table-field.ts` (`TABLE_FIELD_INPUT_TYPE_MAP`), `form-standalone-field.ts`, `form-field-elements-typed.tsx`
- **Submission**: `src/domain/models/app/forms/form-submission-answers-service.ts` (each answer checked and stored), `src/application/use-cases/forms/submit-form-persist.ts` (the one write)
- **Words**: `src/domain/models/app/languages/interpreter-ui-strings-form-questions.ts`, `interpreter-ui-strings-form-messages.ts`
- **Decision**: [DEC-1524](../../decisions.md)
- **E2E Spec**: `specs/forms/date-time-questions.spec.ts`
- **Values read from a record (DEC-1524 A1)**: `form-field-elements-typed.tsx` (`zonedValue`, the time control's starting value), `form-date-time-answer-service.ts` (`isTimeOfDay`, `isCalendarDate`, the duration fold), `form-prefetch-service.ts` (`asAnswer`, `offeredPrefetchValues`), `form-field-elements-date-time.tsx` (`DurationInput`), `visible-when-evaluator.ts` and `form-runtime-conditions.ts` (the clock reading), `form-date-range-validation.ts` (the mapping refusal)

- **Related**: [question-types.md](./question-types.md) — the other question types

---

## Coverage Summary

| User Story                   | Title                                                     | Spec Count | Status   |
| ---------------------------- | --------------------------------------------------------- | ---------- | -------- |
| US-FORMS-DATE-TIME-QUESTIONS | A Form Asks a Time of Day, a Duration or a Range of Dates | 10         | Complete |
| **Total**                    |                                                           | **10**     |          |
