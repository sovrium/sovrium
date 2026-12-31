# Design System — `date-range-picker`

> **Feature Area**: Design System — the UI kit's period primitive
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/date-range-picker.ts`
> **E2E Spec**: `specs/design-system/component-types/form-controls/date-range-picker.spec.ts`
> **Decision**: [DEC-025](../../../../decisions.md) — customization through the
> design block only; the component ships finished

---

## Overview

`date-range-picker` is the period primitive: a
period, typed or picked, with the usual presets.

The category's v1 token STYLING contract stays in
[`../form-controls-gaps.md`](../form-controls-gaps.md). This file carries
`date-range-picker`'s own behavioural claims, on the precedent `swatch` set when
it moved its criteria to
[`../../../pages/design-console/primitives.md`](../../../pages/design-console/primitives.md)
rather than into the styling contract it does not make.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-FORM-CONTROLS-DATE-RANGE-PICKER: a period, typed or picked

**As a** schema author,
**I want to** put a period control on a page, offer the periods a reader
actually picks, and receive the choice as one value,
**so that** "last quarter" is one click rather than eight, and no consumer of
the form has to reassemble a period from two half-submitted fields.

### Why it is not `date-picker` with `datePickerMode: 'range'`

That mode exists and stays: it turns one calendar into a two-click selection.
What a period actually needs is three things that mode does not have and cannot
grow without becoming a second component inside the first.

- **Two months side by side.** A range that crosses a month boundary is the
  common case, and paging one calendar back and forth to pick its two ends loses
  the shape of the selection between clicks. `months` is `2` by default and `1`
  is the narrow-viewport shape, worth declaring where the panel has to fit a
  sidebar.
- **Presets.** "This month" and "Last quarter" are the majority of every period
  a reader picks, and they are the one thing a config cannot express.
- **One value with two ends.** A single date is a string; a period is a pair,
  and the pair has to survive being submitted, formatted and read back.

So the two types sit beside each other in the kit and each `related` points at
the other, rather than one hiding behind a mode flag on the other.

### Presets are a closed vocabulary because the ENGINE computes them

An author cannot write "last month" as a date — the dates have to be computed
when the panel opens, not written down — which is the whole point of the list.
So the members are named rather than declared, and each resolves against the
request's own clock. A member absent from the list is one nobody has taught the
engine to compute yet, which is a schema change and not a config one, so it is
refused by name rather than silently offered and left empty.

`-004` asserts the SHAPE of the resulting interval — first day of a month, last
day of the same month — rather than two literal dates. A test that pinned
literals would be wrong by the first of the next month, and would be asserting
the clock rather than the computation.

Omitting `presets` draws no preset column at all, which is the right default for
a picker over a bounded domain (a project's own dates) where "this quarter" may
name a period with nothing in it. `[]` reads the same way here: unlike
[`rich-text-editor`](rich-text-editor.md)'s `toolbar`, an empty preset list has
no second meaning to distinguish.

### The value is one ISO 8601 interval, not two fields

`2026-09-01/2026-09-30` — the notation ISO 8601 already defines for exactly
this. Two form fields (`periodFrom`, `periodTo`) was the alternative and was
refused: it invents a naming convention every consumer then has to know, and it
lets a half-submitted period exist, which a period is not. One field means one
value, and the slash is where a reader and a parser both split it. Only a test
on the submitted fields can tell the two designs apart, which is what `-006`
does.

`value` takes the same notation, and refuses a preset name by pattern: a preset
is what the panel OFFERS, and accepting one as the initial value would make the
field mean two different things depending on which string it held.

### Configuration

```yaml
components:
  # A period the page opens on, printed both ends on the closed trigger
  - type: date-range-picker
    label: Period
    name: period
    value: 2026-09-01/2026-09-30
    dateFormat: D MMM YYYY

  # The periods a reader actually picks, computed when the panel opens
  - type: date-range-picker
    label: Reporting period
    name: reporting
    placeholder: Pick a period
    presets: ['today', 'last-7-days', 'this-month', 'last-quarter']

  # A bounded domain in a sidebar: one calendar, no presets
  - type: date-range-picker
    label: Sprint
    name: sprint
    months: 1
    minDate: '2026-09-05'
    maxDate: '2026-09-25'
```

### Acceptance Criteria

| Spec ID                                                    | Criterion                                                                                                                   | Status |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-001          | Prints both ends of the period on the closed trigger                                                                        | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-002          | Opens two months by default and one when asked                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-003          | Offers the declared presets, in order, and none when undeclared                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-004          | Resolves a preset against the clock, not the config                                                                         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-005          | Refuses days outside the declared bounds                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-006          | Submits the period as one ISO 8601 interval                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-007          | Fits its panel and its preset labels on a phone                                                                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION   | Rollup consolidating the six criteria into one workflow: a reader picks a period from presets and a calendar                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-2 | Rollup: the panel fits the phone it opened on                                                                               | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-008          | Closes the open panel when the reader clicks away from it                                                                   | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-REGRESSION-3 | Rollup for the dismissal criterion: a reader dismisses the panel by looking elsewhere                                       | ⏳     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-009          | `weekStartsOn: 1` starts both calendars of the panel on Monday; a picker without it keeps the page language's first day     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-010          | On a page whose language starts the week on Monday, both calendars of the panel start on Monday                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-DATE-RANGE-PICKER-011          | Inside a drawer, Escape closes the open panel alone and returns the focus to its trigger; the next Escape closes the drawer | ✅     |

> A click outside the open panel closes it (`-008`); Escape closes the panel alone and returns the focus to its trigger (`-011`).

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/date-range-picker.ts`
  — including `DateRangePresetSchema`, the ten computable periods
- **Island**: `data-island="date-range-picker"` — parts
  `data-date-range-trigger`, `data-date-range-panel`, `data-date-range-month`,
  `data-date-range-preset`, `data-date-range-day`
- **Related**: [`date-picker`](../form-controls-gaps.md) (the `range` mode this
  type is deliberately not), [`time-picker`](../specialty.md)

---

## Known gap — the States section on this type's console page

This type's console page asserts four states above four identical specimens: the
type accepts none of the props the page writes (`disabled`, `readOnly`, `invalid`),
per [DEC-136](../../../../decisions.md).
