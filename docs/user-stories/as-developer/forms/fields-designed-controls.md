# Form Fields: Designed Controls

> **Feature Area**: Forms - Field Rendering
> **Schema**: `src/domain/models/app/forms/fields/table-bound.ts`
> Part of [Form Fields](fields.md); the spec ids keep its sequence.

---

## US-FORMS-FIELDS-DESIGNED-CONTROLS: Every Control of a Form Uses the Design System

**As a** developer,
**I want to** every control a form draws to be the design system's own — multi-choice, people pickers, the choices of a form bound to a custom endpoint and of the one-question layout included —
**so that** a form never mixes browser controls with designed ones, and still submits exactly what a native form would.

### Behaviour

A hosted form already draws a date as the date picker and a choice as the Select (APP-FORMS-341). So are the controls below:

| Control                                          | Drawn as                                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| A `multi-select` column                          | The multi-select combobox: chosen values as chips (`combobox-chips`, `combobox-chip`), options in a list                       |
| A `user` column with `allowMultiple: true`       | The same chip combobox, listing the app's people by name                                                                       |
| A `select` control of a form bound to `endpoint` | The Select, as on a table-bound form                                                                                           |
| A choice question of the `one-question` layout   | The radio group (`radio-group`, `radio-group-item`), arrow keys moving between options, a choice moving on                     |
| A `checkbox` column                              | The horizontal field: the box before its label on the label's first line, the label checking it, the help text under the label |

Each designed control carries its value in inputs named after the field, so the browser's own submission still posts every value: with scripts unavailable, a form posts what it holds. A multi-choice field posts one value per chosen option under its name.

#### A link to several records (APP-FORMS-664)

A `many-to-many` relationship is the choice of several a `multi-select` column draws, over the rows the form offers, and links the record to every row chosen. Each row chosen is judged as a single link is (`APP-FORMS-244`, `-260`, `-261`). No new key: the relationship already says it takes several.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                              | Status |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-348                                 | A multi-select field is the design system's multi-select combobox, never the browser's multiple select, and submitting sends every chosen value under the field's name                                                                 | ✅     |
| APP-FORMS-349                                 | A user field taking several people is a picker on the design system's Select anatomy that allows several choices, and the submission carries every chosen person                                                                       | ✅     |
| APP-FORMS-350                                 | A form bound to a custom endpoint draws its choice as the design system's Select, never the browser's drop-down, and posts the chosen value                                                                                            | ✅     |
| APP-FORMS-351                                 | A choice question of the one-question layout draws its options as the design system's radio group, keeps arrow-key navigation, and still advances on choice                                                                            | ✅     |
| APP-FORMS-352                                 | With scripts unavailable, a form whose multi-select starts on a value still posts that value natively                                                                                                                                  | ✅     |
| APP-FORMS-355                                 | A checkbox column on a hosted form sits beside its label on one line, as a small box the label checks, with its help text under the label, on the form page and embedded, at desktop and phone width                                   | ✅     |
| APP-FORMS-404                                 | A field's `helpText` has an id that its focusable control names in `aria-describedby`, for a text, select, checkbox and file field, on the form's own page and embedded in a page                                                      | ✅     |
| APP-FORMS-405                                 | After a refused submit, a field with a hint names both its error and its hint in `aria-describedby`                                                                                                                                    | ✅     |
| APP-FORMS-406                                 | After a refused submit, a required Select left empty carries `aria-invalid` and names its error on the focusable combobox, never on its hidden input                                                                                   | ✅     |
| APP-FORMS-407                                 | A required Select's list holds only its real options: a `placeholder` is the text of the trigger, never a blank or selected option of the list                                                                                         | ✅     |
| APP-FORMS-664                                 | A link to several records on a hosted form is a choice of several among the rows the form offers, and stores a link to every row chosen, or none; a row it does not offer is refused as one that does not exist, and nothing is stored | ✅     |
| APP-FORMS-FIELDS-DESIGNED-CONTROLS-REGRESSION | A form never mixes browser controls and designed ones                                                                                                                                                                                  | ✅     |

### Out of Scope

- Date and single-choice fields of a table-bound form, already designed (APP-FORMS-341).
- A `date` control on an endpoint-bound form: its controls are declared explicitly and include none.

### Implementation References

- **Field dispatch**: `src/presentation/render/forms/form-field-elements.tsx`, `src/presentation/render/forms/form-field-elements-design.tsx`
- **Field chrome (checkbox orientation)**: `src/presentation/render/forms/form-field-chrome.ts`, `src/presentation/design/forms-default-classes.ts`
- **One-question layout**: `src/presentation/render/forms/form-renderer-one-question.tsx`
- **Endpoint form**: `src/presentation/render/elements/crud-form/endpoint-form-renderer.tsx`
- **Islands reused**: `src/presentation/islands/parts/combobox/combobox-chips.tsx`, `src/presentation/islands/form-controls/radio-island.tsx`, `src/presentation/islands/form-controls/form-field-island.tsx`
- **E2E Spec**: `specs/forms/fields-designed-controls.spec.ts`

---

## Coverage Summary

| User Story                        | Title                                          | Spec Count | Status   |
| --------------------------------- | ---------------------------------------------- | ---------- | -------- |
| US-FORMS-FIELDS-DESIGNED-CONTROLS | Every Control of a Form Uses the Design System | 11         | Complete |
| **Total**                         |                                                | **11**     |          |
