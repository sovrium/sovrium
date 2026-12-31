# Form Fields: Offering a Subset of a Column's Options

> **Feature Area**: Forms - Field Choices
> **Schema**: `src/domain/models/app/forms/fields/table-bound.ts`
> **Origin**: split out of [Form Fields](fields.md), which is at its fifty-criterion cap; the spec ids keep the `APP-FORMS-` sequence. Decisions: DEC-928, DEC-929, DEC-997.

---

## US-FORMS-FIELDS-OPTION-SUBSET: A Form Field Offers Only the Options It Lists

**As a** developer,
**I want to** list, on a form field bound to a `single-select` or `multi-select` column, the options that form offers,
**so that** a column may hold a value the people running the app grant — a founding-member plan, an internal-only extra — that a form never offers and never accepts.

### Behaviour

A table field offers every option of its select column, in the column's order. With `options`, it offers only the values it lists, in the order it lists them:

```yaml
tables:
  - name: memberships
    fields:
      - name: plan
        type: single-select
        options: [day-pass, flex-desk, fixed-desk, private-office, founding-member]
forms:
  - name: join
    submitTo: { table: memberships }
    fields:
      - kind: table-field
        column: plan
        required: true
        options:
          - { value: flex-desk, label: 'Flex desk, any free seat' }
          - { value: day-pass }
          - { value: fixed-desk }
          - { value: private-office }
```

- Each entry is `{ value, label? }`, the shape a standalone field's `options` takes. `value` must be one of the column's options; `label` renames it on this form only, and the column's own label is shown without one.
- It is an **allow-list**: an option the column gains later is not offered until the form lists it, so an operator-only value added to the column never appears on a form by accident.
- The page served for the form names a withheld value nowhere — not in a control, not in the data a Select loads from.
- **On submit**, a value outside the list is refused exactly as a value the column does not hold: `400`, the field named, the same words, so the answer does not tell a withheld value from an unknown one. A multi-choice answer carrying one withheld value among offered ones is refused whole. Nothing is stored.
- **When the config is validated**, each of these is refused with a message naming the form, the field and the value: a value the column does not hold; a value listed twice; `options` on a column that is neither `single-select` nor `multi-select` (a `relationship` column narrows its choices with `optionsSource`); a literal field `defaultValue` the list does not offer.
- A `defaultValue` that is a reference — `$query.plan`, `$user.…`, `$now` — is not checked when the config is validated: what it names is only known when the form is opened. A link naming an offered value preselects it; a link naming a withheld value is refused at submit exactly as an unknown value.
- **A prefill is held to the list too.** A literal value a field with `options` does not offer, written in the form's own `prefill` or in the `inlinePrefill` of a page embedding the form, is refused when the config is validated, naming the form (and the page), the field, the value and where it was written: the field would start on a value no submission of it could keep. A reference (`$query.…`, `$user.…`, `$parent.…`, `$record.…`) is not checked then, since it names nothing until a page is opened.
- **A value the form filled itself is named when it is refused.** A hidden field with `options` and a `defaultValue` keeps only a value the server could have rendered into it; when that value is one the field does not offer (a page prefilling it from the record it shows, say), the submission is refused with an answer naming the field and the value, since the submitter chose neither. A hidden field any of whose sources is a `$query` link keeps the plain refusal, because the visitor writes that link herself.
- **The edit link** an `editAfterSubmit` form hands out is held to the same list: an edit carrying a withheld value is refused exactly as an unknown value, and the record keeps what was submitted.
- **`submitTo.mapping` cannot route around the list**: a mapping that writes a column a field of the same form narrows with `options`, or that carries the narrowed field to another column, is refused when the config is validated, naming the form, the field and the column.
- The column itself is unchanged: the records API, an automation and the console still write and show every option, the withheld ones included.

### Options offered by a condition

An option may carry its own `visibleWhen`: it is offered only while its condition holds on the other answers, so one question narrows another's choices ("which workshop" lists only the workshops of the day picked). It applies to the options of a standalone `select`, `multi-select` or `radio` question and to the `options` a table field lists from its select column, with the condition language of `visibleWhen`.

```yaml
fields:
  - kind: standalone
    name: day
    inputType: radio
    label: Which day will you come?
    options: [{ value: saturday, label: Saturday }, { value: sunday, label: Sunday }]
  - kind: standalone
    name: workshop
    inputType: select
    label: Which workshop?
    options:
      - {
          value: bread,
          label: Sourdough bread,
          visibleWhen: { field: day, operator: eq, value: saturday },
        }
      - {
          value: pasta,
          label: Fresh pasta,
          visibleWhen: { field: day, operator: eq, value: saturday },
        }
      - {
          value: cheese,
          label: Cheese making,
          visibleWhen: { field: day, operator: eq, value: sunday },
        }
      - { value: tasting, label: Open tasting }
```

- An option whose condition does not hold is not offered: a radio or a checkbox is hidden and disabled, and a Select's list leaves it out. The page is served with the options its prefill gives, so a page opened without JavaScript or with a `$query` prefill lists the right ones.
- An option the respondent had chosen and that a later answer withdraws is unchosen and not sent; it comes back unchosen. When the options of a question change without the focus moving there, a polite status of the question says so ("The choices for Which workshop? changed"; « Les choix de Which workshop? ont changé »), since an answer may have been cleared.
- **On submit**, an answer naming an option whose condition does not hold on the answers received is refused exactly as a value the field does not offer, and a multi-choice answer carrying one is refused whole. Nothing is stored.
- **One question at a time**: a one-question form offers the same options as the whole page, on its radios and on its checklist, and a choice withdrawn on an earlier screen is unchosen when the respondent reaches it again.
- **Every standalone choice is an allow-list**: a standalone `select`, `multi-select` or `radio` question with `options` refuses a submitted value outside them with the same refusal, whether or not one of its options has a `visibleWhen`; a table field is held by its column already. There is no escape: a question that takes a free answer is a text question beside the choice.
- **When the config is validated**, an option condition reading a field the form does not have or the question itself is refused, naming the form, the field and the name; so is a condition on an option of a ranking, which puts every option it lists in order.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                                                        | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-356                             | A select field with `options` offers only the listed values, in the listed order, under the label the form gives them, on the form page and embedded alike, naming a withheld value nowhere in the page, while a field without `options` offers every option of its column                                       | ✅     |
| APP-FORMS-357                             | A submitted value the field does not offer is refused exactly as a value the column does not hold, a multi-choice answer carrying one is refused whole, and nothing is stored, while an offered value is filed                                                                                                   | ✅     |
| APP-FORMS-358                             | `options` naming a value the column does not hold, listing a value twice, set on a column without options, or a `defaultValue` outside them is each refused when the config is validated, naming the form, the field and the value                                                                               | ✅     |
| APP-FORMS-359                             | A field with `options` may start from a reference such as `$query.plan`: the config validates, a link naming an offered value preselects it and is filed, and a link naming a withheld value is refused at submit exactly as an unknown value                                                                    | ✅     |
| APP-FORMS-360                             | An edit through the private edit link carrying a value the field withholds is refused exactly as an unknown value, and the record keeps what was submitted                                                                                                                                                       | ✅     |
| APP-FORMS-361                             | `submitTo.mapping` writing a column a field narrows with `options`, or carrying that field to another column, is refused when the config is validated, naming the form, the field and the column                                                                                                                 | ✅     |
| APP-FORMS-369                             | A literal prefill value, written in the form's `prefill` or in the `inlinePrefill` of a page embedding it, that a field with `options` does not offer is refused when the config is validated, naming the form, the field, the value and where it was written, while an offered literal or a reference validates | ✅     |
| APP-FORMS-370                             | A hidden field with `options` and a `defaultValue`, filled by the server with a value it does not offer, is refused with an answer naming the field and the value, and nothing is stored, while a hidden field a `$query` link fills is still refused exactly as an unknown value                                | ✅     |
| APP-FORMS-529                             | An option with `visibleWhen` is offered only while its condition holds, for a radio, a Select and a multi-select, and the page is served listing the options a `$query` prefill gives                                                                                                                            | ✅     |
| APP-FORMS-530                             | A chosen option that a later answer withdraws is unchosen and not sent, comes back unchosen, and a polite status of the question says its choices changed, in the page language                                                                                                                                  | ✅     |
| APP-FORMS-531                             | A submitted answer naming an option whose condition does not hold on the answers received is refused exactly as a value the field does not offer, a multi-choice answer carrying one is refused whole, and nothing is stored                                                                                     | ✅     |
| APP-FORMS-532                             | An edit link keeps an option still offered, a draft resumed from the mailed link and the page drawn again after a refused post without JavaScript list the options of the answers they hold, and a condition reading an earlier step narrows a later step                                                        | ✅     |
| APP-FORMS-533                             | An option condition reading a field the form does not have or the question itself, or set on a ranking's option, is refused when the config is validated, naming the form, the field and the name                                                                                                                | ✅     |
| APP-FORMS-548                             | On a one-question form an option withdrawn by its condition is not offered, on a radio and on a checklist, and a chosen one is unchosen when a later answer withdraws it                                                                                                                                         | ✅     |
| APP-FORMS-551                             | A standalone `select`, `multi-select` or `radio` question with `options` refuses a submitted value outside its options with the option-subset refusal, whether or not an option has a `visibleWhen`, and nothing is stored                                                                                       | ✅     |
| APP-FORMS-627                             | A standalone question whose choices are read from a table refuses, when the form is sent, a value it did not offer: a row its filter leaves out is refused exactly as a value no row holds, naming the question, and nothing is stored or run                                                                    | ✅     |
| APP-FORMS-FIELDS-OPTION-SUBSET-REGRESSION | A form offers, and accepts, only the options its field lists                                                                                                                                                                                                                                                     | ✅     |

### Inspiration

Airtable's native forms let a form limit which of a select field's options can be picked; third-party form builders over a base (miniExtensions) offer the same, statically or by condition. Sovrium keeps the static allow-list, and an option narrowed by another answer is the option's own `visibleWhen` (the "update the options of a field" condition of Jotform), evaluated by the browser and again by the server ([DEC-1384](../../decisions.md)).

### Out of Scope

- An `exclude` list (DEC-928: an allow-list fails closed when the column grows).
- Narrowing a page `form` component's select: an edit form shows what the record holds.
- Filing a hidden field's default in place of a server-filled value the list does not offer (DEC-997: the allow-list fails closed, and a silent substitution would file the record under a plan nobody chose).
- A lookup default (`defaultValue: { lookup: … }`) on a field with `options`: a lookup applies to a `relationship` column and `options` to a select column, so the two can never meet on one field.

### Implementation References

- **Schema**: `src/domain/models/app/forms/fields/table-bound.ts` (`options`), the choice shape shared with `src/domain/models/app/forms/fields/standalone.ts` (`FormFieldChoiceSchema`)
- **Validation**: `src/domain/models/app/forms/forms-validation.ts`, `src/domain/models/app/forms/form-option-subset-validation.ts`
- **Choices served**: `src/domain/models/app/forms/form-option-source-service.ts`, `src/presentation/render/forms/form-field-resolver.ts`
- **Submit refusal**: `src/domain/models/app/forms/form-submission-answers-service.ts`
- **E2E Spec**: `specs/forms/fields-option-subset.spec.ts`

---

## Coverage Summary

| User Story                    | Title                                         | Spec Count | Status   |
| ----------------------------- | --------------------------------------------- | ---------- | -------- |
| US-FORMS-FIELDS-OPTION-SUBSET | A Form Field Offers Only the Options It Lists | 15         | Complete |
| **Total**                     |                                               | **13**     |          |
