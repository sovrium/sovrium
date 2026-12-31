# Calculation Fields

> **Feature Area**: Forms — Read-only values computed from sibling fields
> **Schema**: `src/domain/models/app/forms/fields/calculation.ts`
> **E2E Specs**: `specs/forms/calculation-fields.spec.ts`

## US-FORMS-CALCULATION-FIELDS: Compute a Value From Other Answers

**As a** developer publishing a quote, order or scoring form,
**I want to** declare `kind: calculation` fields whose `formula` combines other fields of the form —
**so that** a submitter sees the total as they type and the stored value can be trusted, without a second formula language.

### Overview

The formula is one template expression in the `{{...}}` grammar automations already use — a field name (`{{subtotal}}`) or a number helper over field names (`{{round (multiply covers price_per_cover) 2}}`). The browser recomputes the value as its inputs change and shows it read-only. The server recomputes it from the submitted inputs in dependency order, stores it under the field's `name`, fills it when the client sent none, and refuses a submission whose value disagrees with `400` `validation_failed` naming the field. A formula naming a field the form does not have, using a helper outside the number family, or forming a cycle with another calculation is refused at boot.

### Configuration

```yaml
forms:
  - id: 1
    name: catering-quote
    title: Catering Quote
    submitTo: { table: catering_orders }
    fields:
      - { kind: table-field, column: customer, required: true }
      - { kind: standalone, name: covers, inputType: number, label: Covers, required: true }
      - {
          kind: standalone,
          name: price_per_cover,
          inputType: number,
          label: Price per cover,
          required: true,
        }
      - kind: calculation
        name: subtotal
        label: Subtotal
        formula: '{{round (multiply covers price_per_cover) 2}}'
      - kind: calculation
        name: total_with_service
        label: Total with service
        formula: '{{round (multiply subtotal 1.1) 2}}'
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                         | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-CALCULATION-001        | A calculation shows a read-only value that recomputes in the browser as its inputs change, with no submit                                         | ✅     |
| APP-FORMS-CALCULATION-002        | A calculation reading another calculation is computed after it, in the browser and on the server, which fills both when the client sent neither   | ✅     |
| APP-FORMS-CALCULATION-003        | A submitted value that matches the server's computation is accepted and stored under the field's name in the submission ledger                    | ✅     |
| APP-FORMS-CALCULATION-004        | A submission whose computed value disagrees with the server's is refused with `400` `validation_failed` naming that field, and nothing is written | ✅     |
| APP-FORMS-CALCULATION-005        | A formula naming a field the form does not have is refused at boot, naming the form, the calculation and the unknown name                         | ✅     |
| APP-FORMS-CALCULATION-006        | A formula using a helper outside the number family is refused at boot, naming the field and the helper                                            | ✅     |
| APP-FORMS-CALCULATION-007        | Two calculations that depend on each other are refused at boot as a cycle, naming both                                                            | ✅     |
| APP-FORMS-CALCULATION-008        | A calculation reading a multi-select drawn as a chip combobox recomputes as chips are picked and removed, and the submission is accepted          | ✅     |
| APP-FORMS-CALCULATION-009        | With a calculation following it, a multi-select keeps its open list in place when an option is picked, so a second option is picked at once       | ✅     |
| APP-FORMS-CALCULATION-REGRESSION | A customer builds a catering quote whose totals follow the inputs, the server agrees with them, and a forged total is refused                     | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/calculation.ts` (re-exported by `src/domain/models/app/forms/index.ts`)
- **E2E Specs**: `specs/forms/calculation-fields.spec.ts`
- **Manual**: `src/domain/models/app/forms/form-fields.docs.md`
- **Domain**: `src/domain/models/app/forms/form-calculation-service.ts` (parse, evaluate, dependency order, submission recompute) and `form-calculation-validation.ts` (boot refusals)
- **Server**: `src/application/use-cases/forms/submit-form.ts` (`processSubmissionBody` recomputes and refuses)
- **Browser**: `src/presentation/render/forms/form-runtime-calculations.ts` (ES5 evaluator over the server-parsed tree, pinned by `form-runtime-calculations.test.ts`)

### Implementation Notes

- **Grammar**: the schema accepts exactly one `{{...}}` expression (no infix arithmetic). The evaluator is the number-helper subset of the automation template helpers; the browser needs a small evaluator for that subset rather than the whole template engine in the client bundle.
- **Trust**: the server is the authority; the browser value is a display convenience. A mismatch is a validation error, never silently overwritten.
- **Inspiration**: Tally calculated fields, Jotform form calculation widget, Typeform variables. Each ships its own formula syntax; Sovrium reuses the one its automations already document.
