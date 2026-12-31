# Form Conditional Logic

> Showing, requiring, enabling or offering a field or an option based on what the submitter has entered: one condition shape shared by every rule.

Use when the person asks: "only ask for the company name if they tick company", "make phone required when they choose phone", "only offer the bread workshop on Saturday", "grey out the VAT number until they say yes".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
forms:
  - id: 1
    name: signup
    title: Sign up
    submitTo: { storeSubmission: true }
    fields:
      - {
          kind: standalone,
          name: contact_method,
          inputType: select,
          options: [{ value: email }, { value: phone }],
        }
      - kind: standalone
        name: phone
        inputType: phone
        visibleWhen: { field: contact_method, operator: eq, value: phone }
        requiredWhen: { field: contact_method, operator: eq, value: phone }
      - {
          kind: standalone,
          name: has_vat_number,
          inputType: radio,
          options: [{ value: 'yes' }, { value: 'no' }],
        }
      - kind: standalone
        name: vat_number
        inputType: short-text
        required: true
        enabledWhen: { field: has_vat_number, operator: eq, value: 'yes' } # on screen, closed until it holds
      - {
          kind: standalone,
          name: day,
          inputType: radio,
          options: [{ value: saturday }, { value: sunday }],
        }
      - kind: standalone
        name: workshop
        inputType: select
        options:
          - {
              value: bread,
              label: Sourdough bread,
              visibleWhen: { field: day, operator: eq, value: saturday },
            }
          - { value: tasting, label: Open tasting }
```

<!-- sovrium:options VisibleWhenConditionSchema -->

## Constraints

- A condition names a `field`, an `operator` and a `value`; `empty` and `notEmpty` take no value, `in` and `notIn` an array. `and` holds when every child holds, `or` when any does; they nest.
- A ticked checkbox on a single-page form is sent as `on`; a clear one is not sent.
- Rules apply live on the form's page, in a page placing it with `formRef`, and in a dialog; the server applies them again on submit. A hidden field is neither validated nor sent. A `section` takes `visibleWhen` to hide a group.
- `enabledWhen`: while it does not hold, nothing the field holds is sent and `required` does not apply; the value returns intact.
- An option with `visibleWhen` is offered only while it holds; a withdrawn chosen option is unchosen, and an answer naming it is refused.
- Refused at start, naming the field: `disabledWhen` on a hosted form field. Use `visibleWhen` or `enabledWhen`.
- Refused when read: a field the form lacks; an operator unfit for the type (`gte` on text); a condition on a ranking's option or reading the question itself.
- A rule reading a `hidden: true` field is applied by the server only.
- Conditions reach the browser with the values they compare: never a secret; gate with `access` instead.
- Step branching: **Multi-Step Forms**. A value chosen by cases: **Calculated Form Fields**.

## Prove it live

Choose phone on `/forms/signup`: the phone field appears and sending it empty answers `400`.
