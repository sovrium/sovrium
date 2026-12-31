# Time Picker

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/index.ts#time-picker`
> **E2E Specs**: `specs/pages/form-controls/`

---

## Overview

The time picker component provides a time selection input that supports both 12-hour (AM/PM) and 24-hour formats. It allows constraining the selectable time range and configuring the minute step granularity. This component is useful for scheduling interfaces, booking forms, and any configuration requiring precise time input.

### Component Types Covered

| Component   | Schema Type   | Purpose                                            |
| ----------- | ------------- | -------------------------------------------------- |
| Time Picker | `time-picker` | Time selection input with format and range options |

---

## US-PAGES-FORM-CONTROLS-TIME-PICKER: Time Selection

**As a** developer,
**I want to** add a time picker component to a page,
**so that** users can select a time value with configurable format and constraints.

### Configuration

```yaml
pages:
  - name: scheduling
    path: /scheduling
    components:
      - type: time-picker
        props:
          id: meeting-start
          aria-label: Meeting start time
          placeholder: Select start time
        timeFormat: '24h'
        minTime: '08:00'
        maxTime: '18:00'
        minuteStep: 15

      - type: time-picker
        props:
          id: alarm-time
          aria-label: Alarm time
          placeholder: Set alarm
        timeFormat: '12h'
        minuteStep: 5
```

### Acceptance Criteria

| Spec ID                  | Criterion                                                                                                                                             | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-TIMEPICKER-001 | `type: 'time-picker'` renders a time input that accepts user-entered time values                                                                      | ✅     |
| APP-PAGES-TIMEPICKER-002 | `timeFormat: '12h'` shows AM/PM selector                                                                                                              | ✅     |
| APP-PAGES-TIMEPICKER-003 | `minTime` and `maxTime` constrain the selectable range                                                                                                | ✅     |
| APP-PAGES-TIMEPICKER-004 | The time picker is drawn as a field whose label sits above one input group: the time input and a clock glyph at its end                               | ✅     |
| APP-PAGES-TIMEPICKER-005 | Clicking the time picker opens a list of the allowed times, every `minuteStep` from `minTime` to `maxTime`, named by the field's label                | ✅     |
| APP-PAGES-TIMEPICKER-006 | Picking a time from the list puts it in the field and closes the list                                                                                 | ✅     |
| APP-PAGES-TIMEPICKER-007 | From the keyboard, Enter opens the list on the first time, the arrows move the highlight, Enter picks the highlighted time and Escape closes the list | ✅     |
| APP-PAGES-TIMEPICKER-008 | With `timeFormat: 12h` the list reads 8:00 AM to 6:00 PM, and a pick still stores the 24-hour time                                                    | ✅     |
| APP-PAGES-TIMEPICKER-009 | `design.components.time-picker` styles the list through its parts `content` (the panel) and `item` (a row)                                            | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Field, Input Group

`time-picker` is drawn as shadcn/ui's Field around an Input Group (`-004`). The root is named `field` and keeps `data-component="time-picker"`; the label is the field label (`field-label`), and it sits above the control. The control is one input group (`input-group`) holding the native time input (`input-group-control`, still `type="time"`, still named by the label, with its `min`, `max` and `step`) and an addon at its end (`input-group-addon`, aligned `inline-end`) that draws a clock glyph in place of the browser's own picker icon. The group's edge paints the input role, so `design.colors.input` recolours it. An invalid value paints the destructive ring and a disabled picker dims, as every Sovrium field does.

### A time is picked from a list (`-005` to `-009`, DEC-1822)

Reference: shadcn/ui Combobox (a list opened from a field)

Opening the picker (a click on the field, or Enter on it) lists the times a reader may choose: every `minuteStep` from `minTime` to `maxTime` (`-005`), each row read in `timeFormat` (`-008`). A pick fills the field and closes the list (`-006`); from the keyboard the arrows move the highlight, Enter picks, Escape closes (`-007`). A time can be typed too, and the stored value is `HH:mm`. The list is computed by the server. `design.components.time-picker` reaches it through two parts, `content` and `item` (`-009`).

```yaml
- type: time-picker
  props: { id: appointment-time, label: Appointment time }
  minTime: '08:00'
  maxTime: '18:00'
  minuteStep: 30
```

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts#time-picker`
- **Schema**: `src/domain/models/app/pages/components/index.ts` → `timeFormat`, `minTime`, `maxTime`, `minuteStep`

---

## Regression Tests

| Spec ID                           | Workflow                                        | Status |
| --------------------------------- | ----------------------------------------------- | ------ |
| `APP-PAGES-TIMEPICKER-REGRESSION` | Time picker renders with format and constraints | `[ ]`  |

---

## Coverage Summary

| User Story                         | Title          | Spec Count           | Status   |
| ---------------------------------- | -------------- | -------------------- | -------- |
| US-PAGES-FORM-CONTROLS-TIME-PICKER | Time Selection | 9                    | Complete |
| **Total**                          |                | **9 + 1 regression** |          |
