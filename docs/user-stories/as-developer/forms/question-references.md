# Question References

> **Feature Area**: Forms — One question written once, placed in several forms
> **Schema**: `src/domain/models/app/forms/fields/field.ts` (a `question-ref` member)
> **E2E Specs**: `specs/forms/question-references.spec.ts`

## US-FORMS-QUESTION-REFERENCES: Place a Question Declared in One Form in Other Forms

**As a** developer whose forms ask the same consent, allergy or satisfaction question,
**I want to** write the question once, in one form, and place it in the others by reference,
**so that** a change to its wording or its options reaches every form at once, and no copy drifts.

### Overview

A field `{ kind: question-ref, form: <home form>, field: <question name> }` places the home form's
question in this form, as if it were written here. The reference may set `required` and
`visibleWhen` for this form only; the label, help, options, checks, mask, media and `$t:` keys are
the home question's ([DEC-1440](../../decisions.md)).

### Configuration

```text
forms:
  - id: 1
    name: patient-intake
    title: Patient intake
    submitTo: { table: patients }
    fields:
      - { kind: table-field, column: full_name, required: true }
      - kind: standalone
        name: allergies
        inputType: radio
        label: $t:question.allergies
        helpText: Include food and medicine.
        options: [{ value: none }, { value: food }, { value: medicine }, { value: both }]
  - id: 2
    name: dental-visit
    title: Dental visit
    submitTo: { table: dental_visits }
    fields:
      - { kind: table-field, column: patient_name, required: true }
      - { kind: question-ref, form: patient-intake, field: allergies, required: true }
```

- **References are expanded when the config is read**, before the other checks, so a step,
  `display.shuffle`, a condition, recall and `prefill` name the question by its name, as a local one.
- **Only a standalone question can be referenced**, and one that names no other field of its home
  form: a table field belongs to its form's table, a calculation and a signature to their form's other
  fields, and a condition, an option's condition, a recall or a mask naming another field would point
  at nothing in the form it lands in. A reference to a reference, an unknown form or field, and a name
  this form already uses are refused, each naming the form and the field.
- **Nothing travels but the question**: the home form's access, availability, destination and
  display are not inherited. The answer is stored under the question's name in this form.
- **A change to the home question reaches every form at the next config read**; renaming it renames
  the stored key everywhere.
- **A referenced question's options are read with the placing form's authority**, as a local
  question's are: placed in a form everyone may answer, an `optionsSource` shows its table's display
  column to everyone, including after a later edit of the home question
  ([DEC-1451](../../decisions.md) point 8).

**Unit contract** (no E2E id; [DEC-1451](../../decisions.md) point 8): expansion is linear in the
number of fields. 8,000 references spread over 400 forms expand within one second, and each field is
visited a bounded number of times whatever the number of references.

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                     | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-QUESTION-REFERENCES-001        | Two forms referencing a question of a third draw its label, help and options as its home form does, and each stores the answer under the question's name                                                                      | ✅     |
| APP-FORMS-QUESTION-REFERENCES-002        | A reference's own `required` and `visibleWhen` apply in its form only: the home form keeps the question optional and always shown                                                                                             | ✅     |
| APP-FORMS-QUESTION-REFERENCES-003        | A reference to an unknown form or field, to a table field, a calculation, a signature or a section, to another reference, to a question naming another field of its form, or taking a name already used is refused, naming it | ✅     |
| APP-FORMS-QUESTION-REFERENCES-004        | A referenced question's `$t:` label is translated on a French page of the referencing form, and a step and `display.shuffle.keepInPlace` of that form name it by its name                                                     | ✅     |
| APP-FORMS-QUESTION-REFERENCES-005        | A referenced question keeps its answer when a refused post without JavaScript draws the form again, and through an edit link                                                                                                  | ✅     |
| APP-FORMS-QUESTION-REFERENCES-REGRESSION | A clinic asks its allergy question once and places it in its dental and physiotherapy forms                                                                                                                                   | ✅     |

### Implementation References

- **Schema**: a `QuestionRefFieldSchema` in its own file under `src/domain/models/app/forms/fields/`, a member of `FormFieldSchema` (`fields/field.ts`)
- **Read-time expansion**: beside the forms' cross-checks in `src/domain/models/app/forms/forms-validation.ts`, run before them
- **Related**: [fields.md](./fields.md) — the standalone question a reference copies
- **Related**: [conditional-logic.md](./conditional-logic.md) — why a question naming another field cannot travel
