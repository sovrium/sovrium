# Action Types: Date Actions

> **Feature Area**: Automations - Timezone- and Locale-Aware Date Operations
> **Schema**: `src/domain/models/app/automations/actions/date/index.ts`

## Overview

Date actions cover formatting, parsing, calendar arithmetic and calendar boundaries over a **closed** token vocabulary, in any IANA timezone and BCP 47 locale.

`src/domain/kernel/format/date-tokens.ts` holds the zone- and locale-aware tokenizer they share: it reads a pattern in a single pass.

### Shared Behavior

- **Timezone**: every operator takes an optional `timezone` (IANA name; a fixed offset such as `+02:00` also resolves, but cannot express DST). Default `UTC`.
- **Locale**: `format` and `now` take an optional `locale` (BCP 47) driving the NAME tokens (`MMMM`, `MMM`, `EEEE`, `EEE`). Default `en-US`, chosen for determinism — the host locale would make output machine-dependent.
- **Closed token set**: `yyyy MM dd HH mm ss MMMM MMM EEEE EEE`, plus the legacy aliases `YYYY`/`DD`. Any other letter outside a `'`-quoted literal **fails the step**; it is never emitted verbatim.
- **Instants are ISO 8601 UTC** on the wire. `add`, `subtract`, `startOf`, `endOf`, `parse` and `now` all return `{ instant }`; `format` returns `{ formatted }`; `diff` returns `{ value }`.
- **Units are singular** (`day`, `month`) while duration counts are plural (`days: 7`).

### Determinism

`now` is the only operator that reads a clock. The other seven return the same answer forever given the same props, which is what makes a run reproducible from its recorded inputs.

### Configuration

```yaml
automations:
  - name: daily-digest
    trigger:
      type: cron
      expression: '0 6 * * *'
      timezone: Europe/Paris
    actions:
      # Current instant, plus a French rendering in one step
      - name: stamp
        type: date
        operator: now
        props:
          pattern: "EEEE dd MMMM yyyy 'à' HH:mm"
          timezone: Europe/Paris
          locale: fr-FR

      # Bracket "today in Paris" — a closed [startOf, endOf] range a record
      # filter consumes with gte / lte
      - name: dayStart
        type: date
        operator: startOf
        props:
          input: '{{stamp.instant}}'
          unit: day
          timezone: Europe/Paris
      - name: dayEnd
        type: date
        operator: endOf
        props:
          input: '{{stamp.instant}}'
          unit: day
          timezone: Europe/Paris

      # Calendar arithmetic, DST-correct in the zone
      - name: dueDate
        type: date
        operator: add
        props:
          input: '{{stamp.instant}}'
          days: 30
          timezone: Europe/Paris

      # Signed distance — negative means overdue
      - name: daysLate
        type: date
        operator: diff
        props:
          from: '{{trigger.record.dueAt}}'
          to: '{{stamp.instant}}'
          unit: day
          timezone: Europe/Paris

      # Read an author-entered wall-clock string back into an instant
      - name: readEntered
        type: date
        operator: parse
        props:
          input: '{{trigger.data.enteredAt}}'
          pattern: 'yyyy-MM-dd HH:mm'
          timezone: Europe/Paris
```

---

## US-AUTOMATIONS-ACTIONS-DATE: Date Actions

**As a** developer,
**I want to** configure date actions (format, parse, add, subtract, diff, startOf, endOf, now),
**so that** automations can render, read and compute over dates in the timezone and language of the people reading them, instead of silently answering in UTC and English.

### Why the timezone is the point

"Everything created today" is the most common reporting filter there is, and it is wrong in UTC for every user who is not in UTC: for a Paris team, midnight UTC is 01:00 or 02:00 local, so an hour or two of yesterday lands in today's report every single day. The same asymmetry shows up in arithmetic — adding one day across a DST boundary must land on the same wall-clock time the next day, 23 or 25 hours later, not 24.

### Two behaviours worth stating explicitly

- **`parse` reports validity as DATA** (`{ instant: string | null, valid: boolean }`), not as a step failure. A string that does not match the pattern is a fact about the input, so failing the step would burn the `retry` budget on a verdict that cannot change and would stop the branch before a downstream `filter`/`path` could route the bad row. A malformed **pattern** is the opposite case — an author error — and does fail the step.
- **Operators are callable from a `code` action** as `context.actions.date.<operator>(props)`. That path synthesises raw props and never decodes them against these schemas, so the handler repeats every guard the schema expresses; an invalid timezone there surfaces as a rejected promise the author can catch, not as a silent UTC answer.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                 | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DATE-FORMAT-001   | date:format renders an instant in a given timezone and locale, using localised month and weekday names                                                    | ✅     |
| APP-AUTOMATION-ACTION-DATE-FORMAT-002   | date:format fails the step on a token outside the closed vocabulary rather than emitting it literally                                                     | ✅     |
| APP-AUTOMATION-ACTION-DATE-PARSE-001    | date:parse reports an unreadable input as valid:false data and lets the run continue                                                                      | ✅     |
| APP-AUTOMATION-ACTION-DATE-PARSE-002    | date:parse reads a wall-clock string in the given timezone                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-DATE-ADD-001      | date:add shifts by calendar days in the given timezone, so a day across a DST boundary is 23 hours and not 24                                             | ✅     |
| APP-AUTOMATION-ACTION-DATE-ADD-002      | a date:add or date:subtract with no duration component is rejected at config validation                                                                   | ✅     |
| APP-AUTOMATION-ACTION-DATE-ADD-003      | date:add treats hour-and-below as FIXED elapsed time, so 24 hours and 1 day part company across a DST boundary                                            | ✅     |
| APP-AUTOMATION-ACTION-DATE-SUBTRACT-001 | date:subtract shifts an instant backward by a positive duration                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-DATE-SUBTRACT-002 | date:subtract applies the same fixed/calendar split backwards, so it cannot silently drop its hour-and-below components                                   | ✅     |
| APP-AUTOMATION-ACTION-DATE-DIFF-001     | date:diff is signed, truncated toward zero, and counts calendar days against the given timezone                                                           | ✅     |
| APP-AUTOMATION-ACTION-DATE-STARTOF-001  | date:startOf and date:endOf bound the LOCAL calendar day inclusively, and weeks run Monday to Sunday                                                      | ✅     |
| APP-AUTOMATION-ACTION-DATE-NOW-001      | date:now returns a UTC instant, and renders it in the given timezone and locale when a pattern is supplied                                                | ✅     |
| APP-AUTOMATION-ACTION-DATE-CODE-001     | date operators are callable as context.actions.date.\<operator\> from a code action, where the handler re-applies the guards the schema never gets to run | ✅     |

### Deliberate omissions

Each is covered by an operator that exists, or is left out for the reason given:

- `isBefore` / `isAfter` / `isBetween` — belong in `filter`/`continue` and `ConditionGroupSchema` where the engine's other conditions live; `diff` already returns a signed answer for authors who want it as data.
- `toTimezone` — an instant carries no zone, so the name teaches a wrong model. Subsumed by `format`'s `timezone`, which is the zone the instant is READ in.
- `dayOfWeek` / `isWeekday` / `isWeekend` — `format` with `EEEE` plus a filter. Three operators for one token is the per-library sprawl this type exists to avoid.
- `timestamp` / `fromTimestamp` — epoch tokens (`x`, `X`) are a token-set question, not an operator question.
- Business-day and holiday arithmetic — needs a calendar the platform does not have, and a wrong answer here is worse than no answer.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/date/index.ts` (union of the eight operators)
- **Schema**: `src/domain/models/app/automations/actions/date/props.ts` (shared prop fragments + `isValidTimezone`)
- **Domain service**: `src/domain/kernel/format/date-tokens.ts` (closed token set, `formatWithTokens`, `parseWithTokens`)
- **Handlers**: `src/application/use-cases/automations/action-handlers/date.ts`
- **Handler helpers**: `src/application/use-cases/automations/action-handlers/date-support.ts`
- **Registry**: `src/application/use-cases/automations/action-handlers/index.ts`
