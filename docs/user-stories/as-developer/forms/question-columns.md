# Form Questions Side by Side

> **Feature Area**: Forms - Display
> **Schema**: `src/domain/models/app/forms/form-field-props.ts` (`FormQuestionWidthSchema`), spread as `width` into `src/domain/models/app/forms/fields/table-bound.ts`, `standalone.ts`, `signature.ts` and `calculation.ts`
> **Decision**: DEC-1523.

---

## US-FORMS-QUESTION-COLUMNS: Questions Placed Side by Side on a Form

**As a** developer,
**I want to** give a form's questions a width, so that a first name and a last name, or a postcode and a city, sit side by side on a wide screen,
**so that** a long form reads shorter on a computer and still stacks into one column on a phone, without my writing any layout.

### Behaviour

A question takes the whole row unless it says otherwise. `width` is `full` (the default), `half`, `third` or `two-thirds`:

```yaml
forms:
  - id: 1
    name: delivery-address
    title: Where should we deliver?
    submitTo: { table: deliveries }
    fields:
      - { kind: table-field, column: first_name, label: First name, width: half }
      - { kind: table-field, column: last_name, label: Last name, width: half }
      - { kind: table-field, column: street, label: Street }
      - { kind: table-field, column: postcode, label: Postcode, width: third }
      - { kind: table-field, column: city, label: City, width: two-thirds }
```

- **Rows fill in the declared order**: consecutive questions share a row while their widths add up to one at most; a question that does not fit starts the next row. A section, a repeating group and media take a row of their own. A multi-step form lays out each step on its own.
- **Narrow forms stack**: where the form's questions have less than 480 pixels of width (a phone, or a narrow column of a page holding it with `formRef`), every question takes the whole row, in the declared order. The rule reads the form's own width, not the window's.
- **Each question keeps its parts**: label, help and refusal under its own control, the questions of a row aligned at their top, a long label wrapping inside its column.
- **Hidden questions take no place**: a question hidden by `hidden` or by `visibleWhen` leaves no gap; the questions after it move up, and it takes its place back when it is shown again.
- **Order is unchanged**: reading order, tab order and the order of refusals stay the declared order. On a right-to-left page a row fills from the right.
- **Without JavaScript** the layout is the same: it is drawn by the stylesheet alone.
- **Accessibility**: at 320 pixels wide and at 400% zoom the form is one column with no horizontal scroll (WCAG 1.4.10), and focus follows the declared order (WCAG 2.4.3).

**Refused when the config is read** (`sovrium validate` and `start` alike):

- « Form '{form}': question '{question}' sets width, but a one-question form shows one question per screen; remove width »
- « Form '{form}': question '{question}' sets width, but labels beside their fields (labelPlacement: side) leave room for one question per row; remove width or set labelPlacement: top »
- « Form '{form}': question '{question}' of the repeating group '{group}' sets width; the questions of a repeating group take a row each »

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                        | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-COLUMNS-001        | On a wide screen two `half` questions share a row, top-aligned, the first on the left, each about half the form's width, and the `full` question after them takes the next row                   | ✅     |
| APP-FORMS-COLUMNS-002        | A `third` and a `two-thirds` question share a row, three `third` questions share a row, and a `half` question after a `two-thirds` one starts the next row because it does not fit               | ✅     |
| APP-FORMS-COLUMNS-003        | At 375 pixels wide every question takes the whole row in the declared order with no horizontal scroll, and on a wide screen the tab order is the declared order                                  | ✅     |
| APP-FORMS-COLUMNS-004        | A question hidden by `visibleWhen` leaves no gap: the question after it moves to the start of the row, and returns beside it when it is shown again; a `hidden` question takes no place either   | ✅     |
| APP-FORMS-COLUMNS-005        | Without JavaScript two `half` questions still share a row and the form is stored, and on a right-to-left Arabic page the first `half` question sits on the right                                 | ✅     |
| APP-FORMS-COLUMNS-006        | On a multi-step form each step lays out its own rows, and a section between two `half` questions ends the row, the second starting a row of its own                                              | ✅     |
| APP-FORMS-COLUMNS-007        | `width` on a one-question form, beside `labelPlacement: side`, or on a question of a repeating group is refused when the config is read with its sentence, while the same form without it starts | ✅     |
| APP-FORMS-COLUMNS-REGRESSION | A visitor fills a delivery form laid out in columns on a computer and on a phone                                                                                                                 | ✅     |

### Inspiration

Tally places blocks side by side in columns, stacked on a phone; Fillout gives a field a width (full, half, third); Jotform shrinks fields so they share a line. A width per question is the shape they share, and it keeps the questions in the order a config declares them.

### Out of Scope

- Columns inside a repeating group's row.
- A width set per screen size.
- Dragging questions (the config is the source).

### Implementation References

- **Schema**: `src/domain/models/app/forms/form-field-props.ts` (`FormQuestionWidthSchema`), the four field kinds that spread it
- **Validation**: `src/domain/models/app/forms/forms-validation.ts` (where a form's field rules are walked), `form-question-width-validation.ts` beside it
- **Renderer**: `src/presentation/render/forms/form-flat-fields.tsx`, `form-renderer-multi-step.tsx` (where the questions of a form and of a step are drawn), `form-part-classes.ts` (the classes of a form's parts)
- **Decision**: [DEC-1523](../../decisions.md)
- **E2E Spec**: `specs/forms/question-columns.spec.ts`
- **Related**: [display.md](./display.md) — `labelPlacement`, the side labels that refuse `width`

---

## Coverage Summary

| User Story                | Title                                   | Spec Count | Status   |
| ------------------------- | --------------------------------------- | ---------- | -------- |
| US-FORMS-QUESTION-COLUMNS | Questions Placed Side by Side on a Form | 7          | Complete |
| **Total**                 |                                         | **7**      |          |
