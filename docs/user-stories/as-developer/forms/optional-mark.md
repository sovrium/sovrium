# Marking the Optional Fields of a Form

> **Feature Area**: Forms - Display
> **Schema**: `src/domain/models/app/forms/display.ts` (`requiredMark`), `src/domain/models/app/design/component-parts.ts` (the `optional` part of `form`)
> **Origin**: split out of [Form Display](display.md), which is at its fifty-criterion cap. Decision: DEC-1822.

---

## US-FORMS-OPTIONAL-MARK: A Form Says Which Fields Are Optional

**As a** developer,
**I want to** mark the few optional fields of a form with the word « Optional » instead of marking every required field with `*`,
**so that** my forms follow the writing convention my brand uses, and a respondent reads what they may skip.

### Behaviour

`display.requiredMark` says which fields the form marks. `asterisk`, the default, is a `*` after each required label, explained by a legend. `optional` writes « Optional » after each optional field's label instead, in the page language (`form.optional`, renamed under `sovrium.form.optional`), inside the label so a screen reader hears it with the name; it draws no `*` and no legend, and a required field keeps `aria-required="true"`. A field a condition makes required drops the word while the condition holds. The word is the `optional` part of `design.components.form`. There is no value that marks neither: a reader must be told one or the other. The same form placed on a page with `formRef` follows it.

```yaml
forms:
  - id: 1
    name: new-order
    title: New order
    path: /new-order
    submitTo: { table: orders }
    display: { requiredMark: optional }
    fields:
      - { kind: table-field, column: amount, label: Amount, required: true }
      - { kind: table-field, column: note, label: Note }
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                     | Status |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-659 | With `display.requiredMark: optional`, each visible optional field's label ends with « Optional » in an element of its own, read as part of the field's name, and no required field shows `*` | ✅     |
| APP-FORMS-660 | With `display.requiredMark: optional` the form draws no legend about `*`, and every required field is still announced as required (`aria-required="true"`)                                    | ✅     |
| APP-FORMS-661 | On a French page the word reads « Facultatif », and `sovrium.form.optional` renames it                                                                                                        | ✅     |
| APP-FORMS-662 | `design.components.form.parts.optional` styles the word and nothing else                                                                                                                      | ✅     |
| APP-FORMS-663 | A field made required by a condition loses the word while the condition holds, and shows it again when the condition stops holding                                                            | ✅     |

### Out of Scope

- A form that marks neither required nor optional fields: refused, a reader must be told one or the other.
- The table-bound page form (`type: form` over a table): its labels are drawn in the crud-form island (DEC-1822 point 1).
- The wording of a field's refusal (« This field is required »).

### Implementation References

- **Schema**: `src/domain/models/app/forms/display.ts` — `requiredMark`
- **Renderer**: `src/presentation/render/forms/form-required-legend.tsx` (the legend), `src/presentation/render/forms/form-runtime-conditions.ts` (the mark a condition adds or removes)
- **Decision**: [DEC-1822](../../decisions.md)
- **E2E Spec**: `specs/forms/display.spec.ts`
- **Related**: [display.md](./display.md) — APP-FORMS-381, the legend's size
