# Form Conditional Logic

> Showing or requiring a field based on what the submitter has entered: one condition shape shared by two rules.

`visibleWhen` shows a field only while its condition holds. `requiredWhen` makes it required only then. Both take the same condition.

```yaml
fields:
  - kind: standalone
    name: has_company
    inputType: checkbox
    label: I am signing up on behalf of a company
  - kind: standalone
    name: company_name
    inputType: short-text
    label: Company name
    visibleWhen: { field: has_company, operator: eq, value: 'on' }
    requiredWhen: { field: has_company, operator: eq, value: 'on' }
```

A ticked checkbox on a single-page form is sent as `on`. A clear one is not sent.

The rules apply live as the person answers, on the form's own page, where a page embeds it with `formRef`, and in a dialog. A hidden field is not validated and not sent. The server applies the rules again on submit. A `section` field takes `visibleWhen` to hide a whole group.

## The condition

<!-- sovrium:options VisibleWhenConditionSchema -->

A condition names a `field`, an `operator` and a `value`. `empty` and `notEmpty` take no value; `in` and `notIn` take an array.

```yaml
fields:
  - kind: standalone
    name: contact_method
    inputType: select
    label: Preferred contact method
    options:
      - { value: email, label: Email }
      - { value: phone, label: Phone }
  - kind: standalone
    name: phone
    inputType: phone
    label: Phone number
    visibleWhen: { field: contact_method, operator: eq, value: phone }
    requiredWhen: { field: contact_method, operator: eq, value: phone }
```

## Compound conditions

`and` holds when every child holds, `or` when any does. They nest.

```yaml
visibleWhen:
  and:
    - { field: priority, operator: in, value: [high, urgent] }
    - or:
        - { field: budget, operator: gte, value: 10000 }
        - { field: vip_customer, operator: eq, value: true }
```

:::details When a condition is refused or ignored

- `disabledWhen` on a hosted form field is refused at start, naming the field. Use `visibleWhen` to drop the field, or `enabledWhen` (below) to keep it on screen but closed.
- A condition naming a field the form does not have, or an operator that does not fit the field's type (`gte` on text), is refused when the config is read.
- A rule reading a `hidden: true` field is applied by the server only, since that value never reaches the page.
- Conditions reach the browser with the values they compare. Never put a secret in one; gate the form with `access.password` or `access` instead.

:::

## Step branching

On a multi-step form, a step's `goToWhen` jumps to another step when its condition holds, and a step-level `visibleWhen` removes the step. **Multi-Step Forms** shows both.

## Quoting an earlier answer

`{{first_name}}` in a `label` or `helpText`, or in a step's `title` or `description`, prints the answer to `first_name`. It follows the answer as it is typed, across steps too. A choice prints its option's label. After a bar, a fallback prints while the answer is empty: `{{first_name|there}}`.

```yaml
fields:
  - { kind: standalone, name: first_name, inputType: short-text, label: Your first name }
  - kind: standalone
    name: dietary_needs
    inputType: long-text
    label: 'Thanks, {{first_name}}. Any dietary needs we should plan for?'
    helpText: 'We will print {{first_name}} on your badge.'
```

An answer is always printed as plain text, never as markup. A `$t:` key is translated first, so the translation keeps the braces.

:::details When a quote is refused

- A name that is not a field of the form, or the field carrying the text.
- A field with no text to print: a matrix, an attachment, a checkbox, a JSON column, a link to other records or a signature.
- A quote inside the address of a markdown link or image, as in `[our site]({{website}})`. Quote it in the link's words instead.
- A fallback holding a brace or a bar.

Each message names the form, the field and the name.

:::

## A calculation chosen by the answers

A `calculation` takes up to 50 `cases`, each a `when` condition and a `formula`. The first case that holds gives the value; when none does, the calculation's own `formula` does.

```yaml
- kind: calculation
  name: delivery_fee
  label: Delivery fee
  formula: '{{0}}'
  cases:
    - when: { field: delivery, operator: eq, value: express }
      formula: '{{12}}'
    - when:
        and:
          - { field: delivery, operator: eq, value: standard }
          - { field: order_total, operator: lt, value: 50 }
      formula: '{{4.9}}'
```

Cases do not add up. A quiz score is one calculation per question, summed by another.

:::details When a case is refused

- A case reading a field the form does not have, or the calculation itself, a helper outside the number family, or a cycle between calculations. Refused when the config is read.
- A submitted value that another case would give is refused with 400, naming the field by its label.

:::

## A field open on a condition

`enabledWhen` keeps a field on screen but disabled while its condition does not hold. Nothing it holds is sent, and its `required` does not apply. When the condition holds again, the field opens with its value intact.

```yaml
- kind: standalone
  name: vat_number
  label: VAT number
  inputType: short-text
  required: true
  enabledWhen: { field: has_vat_number, operator: eq, value: 'yes' }
```

## Input masks

`mask` gives a text or phone answer a fixed format: `#` is a digit, `@` a letter, `*` either, and `\` makes the next character literal. Other characters are written for the respondent. The answer is stored as shown.

```yaml
- kind: table-field
  column: phone
  label: Phone
  mask: '## ## ## ## ##'
```

Put a country code in the mask as a literal (`+33 # ## ## ## ##`), or browser autofill fills its digits into the first places.

:::details When a mask is refused

- An answer that does not fill the mask is refused with 400, naming the field and the format. On a multi-step form, Next refuses it before leaving the step.
- A mask on a question that is not `short-text` or `phone` (or a `single-line-text` or `phone-number` column), with no `#`, `@` or `*`, or longer than 64 characters, is refused when the config is read.

:::

## Options offered by a condition

An option of a `select`, `multi-select` or `radio` question can carry its own `visibleWhen`. It is offered only while the condition holds. If a later answer withdraws the chosen option, it is unchosen.

```yaml
- kind: standalone
  name: workshop
  label: Which workshop?
  inputType: select
  options:
    - {
        value: bread,
        label: Sourdough bread,
        visibleWhen: { field: day, operator: eq, value: saturday },
      }
    - {
        value: cheese,
        label: Cheese making,
        visibleWhen: { field: day, operator: eq, value: sunday },
      }
    - { value: tasting, label: Open tasting }
```

:::details When an option condition is refused

- An answer naming a withdrawn option is refused like an option the field does not offer.
- A condition on an option of a ranking, or reading the question itself, is refused when the config is read.

:::
