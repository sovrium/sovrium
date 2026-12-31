# react-day-picker - Calendar grid

## Overview

**Package**: `react-day-picker`, `date-fns`
**Version**: react-day-picker 10.0.3, date-fns 4.4.0
**Purpose**: The day grid of every Sovrium calendar (`date-picker`, `date-range-picker`), drawn through shadcn/ui's `calendar` anatomy (ADR-045 D3)
**Full Reference**: https://daypicker.dev (shadcn's anatomy: https://ui.shadcn.com/docs/components/calendar)
**License**: MIT (both)

Both pins are **exact**: the payload ceilings below are measurements of these versions.
react-day-picker replaced the hand-written month grids in the shadcn parity P7 date-picker
swap; `date-picker/date-grid.tsx` and `date-range-picker/range-month.tsx` were deleted in the
same series.

## Why react-day-picker

- **It is what shadcn's calendar is built on.** Taking it is taking the `calendar` anatomy as
  shadcn ships it.
- **The grid's accessibility is the library's**: the table semantics, the roving focus across
  days, weeks and months, disabled and out-of-range days, and range selection.
- **The cost is size**, and a calendar is only drawn once its popup opens, so the library is
  **lazy-only**.

## date-fns is confined to one file

`date-fns` is react-day-picker's date library and nothing else's. Sovrium's own date logic stays
on Effect `DateTime` and Temporal; the calendar's props speak plain `Date`.

- `src/presentation/islands/parts/day-picker.tsx` is the **only** file that may name `date-fns`,
  and only to re-export its `Locale` type as `DayPickerLocale`.
- `eslint/infrastructure.config.ts` bans `date-fns` and `date-fns/*` everywhere else, and lifts
  the ban for that one file; `eslint/infrastructure.config.test.ts` asserts the wrapper lifts
  `date-fns` and nothing more.

## Where it is used

| File (under `src/presentation/islands/`)                      | Role                                                                                                                       |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `parts/day-picker.tsx`                                        | The adapted shadcn `calendar` file (`Calendar`, its day button). Carries the shadcn MIT notice; row in `shadcn-provenance` |
| `date-picker/date-picker-island.tsx`, `date-picker-popup.tsx` | The single-date picker: a trigger and a Base UI popup holding `Calendar` (`mode="range"` when the field declares a range)  |
| `date-picker/date-default-classes.ts`                         | The trigger's and popup's classes                                                                                          |
| `date-range-picker/range-panel.tsx`                           | The range picker's panel: `Calendar` in `mode="range"`, one or two months                                                  |

## Adaptations from shadcn

- **No `Button`.** The navigation arrows and the day buttons carry base-nova's ghost button
  classes directly, so the grid pulls no recipe into the islands that mount it.
- **No `cn`.** Class lists are joined. A consumer's `classNames` entry REPLACES its slot's default,
  as upstream's spread does, so there is nothing to de-conflict inside one slot.
- **The chevrons are inline SVG** (lucide's paths) instead of the registry's icon-library
  placeholder.

## Payload

Measured by `Island Payload Budget` (`bun run scripts/drift/check-island-payload-budget.ts --table`),
2026-10-13, Bun 1.4.3:

| Measure                          | Before (hand-written grid) | After     | Ceiling   |
| -------------------------------- | -------------------------- | --------- | --------- |
| Eager closure (code)             | —                          | 260,439 B | 261,000 B |
| `date-picker-island` mount       | 12,996 B                   | 83,339 B  | 96,000 B  |
| `date-range-picker-island` mount | 13,032 B                   | 85,228 B  | 99,000 B  |

The two islands share the calendar chunk, so a page holding both downloads it once.
`react-day-picker` (markers `data-broadcast-calendar`, `data-animated-weekdays`) and `date-fns`
(marker `Invalid time value`, its `format()` error text) are rows of `LAZY_ONLY_LIBRARIES`
(`scripts/lib/drift/lazy-only-libraries.ts`): either on the eager path fails the gate.

## Common pitfalls

- **Reaching for `date-fns` to format or compare a date** anywhere else: use Effect `DateTime`.
  The lint ban says so.
- **Passing a `classNames` entry expecting it to merge**: it replaces the slot's default.

## References

- react-day-picker: https://daypicker.dev
- shadcn/ui calendar: https://ui.shadcn.com/docs/components/calendar
- `docs/infrastructure/ui/shadcn.md`
- ADR-045 (`docs/architecture/decisions/045-shadcn-as-the-design-system.md`)
