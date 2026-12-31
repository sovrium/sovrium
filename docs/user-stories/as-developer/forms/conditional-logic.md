# Conditional Logic

> **Feature Area**: Forms — Show/hide, required, disabled rules
> **Schema**: `src/domain/models/app/forms/form-field-props.ts` (`visibleWhen` / `requiredWhen` on `commonFieldProps`), reusing `VisibleWhenConditionSchema` from `src/domain/models/app/forms/visible-when.ts`

## US-FORMS-CONDITIONAL-LOGIC: Conditional Visibility, Required, and Disabled

**As a** developer,
**I want to** declare per-field rules — show/hide a field, mark a field required, or disable it — based on the values of other fields in the same form, with both AND and OR composition,
**so that** I can build forms that adapt to user input the way Typeform, Tally, and Jotform do (e.g. "show the shipping address only when delivery method is shipping; require a card number only when payment is card; disable the discount code when payment is gift card") without writing a single line of code.

### Overview

Conditional logic is the single most-cited gap in Airtable Forms and Notion Forms. Sovrium ships two rule kinds, both shape-compatible with the existing `VisibleWhenSchema` already used by the in-page form component:

- `visibleWhen` — when false, the field is hidden, excluded from validation AND excluded from the submitted payload.
- `requiredWhen` — when true, the field is required on submit; when false, the field is optional even if `required: true` was set.
- `disabledWhen` is **not** a hosted-form rule: `sovrium validate` and `sovrium start` refuse it, see "`disabledWhen` on hosted forms" below.

A rule is either:

- A single-condition object: `{ field, operator, value }`.
- A composition: `{ and: [Rule, ...] }` or `{ or: [Rule, ...] }`. AND and OR can be nested.

This story is the one home of conditional fields. A page form declares no `visibleWhen`, `requiredWhen` or `disabledWhen` ([DEC-264](../../decisions.md), [DEC-273](../../decisions.md)), and a form that needs them is a `forms[]` entry placed with `formRef`.

### Configuration

Show/hide based on another field's value:

```yaml
forms:
  - id: 1
    name: order
    title: Place an Order
    submitTo: { table: orders }
    fields:
      - kind: standalone
        name: delivery_method
        inputType: select
        options:
          - { value: Shipping, label: Shipping }
          - { value: Pickup, label: Pickup }

      - kind: standalone
        name: shipping_address
        inputType: long-text
        label: Shipping address
        visibleWhen:
          field: delivery_method
          operator: eq
          value: Shipping

      - kind: standalone
        name: pickup_location
        inputType: select
        label: Pickup location
        options:
          - { value: Paris, label: Paris }
          - { value: London, label: London }
          - { value: Berlin, label: Berlin }
        visibleWhen:
          field: delivery_method
          operator: eq
          value: Pickup
```

Conditional required + AND composition:

```yaml
forms:
  - id: 2
    name: payment
    title: Payment Details
    submitTo: { table: payments }
    fields:
      - kind: standalone
        name: payment_method
        inputType: select
        options:
          - { value: Card, label: Card }
          - { value: Invoice, label: Invoice }
          - { value: Gift Card, label: Gift card }

      - kind: standalone
        name: card_number
        inputType: short-text
        label: Card number
        # Only visible AND only required when paying by card
        visibleWhen: { field: payment_method, operator: eq, value: Card }
        requiredWhen: { field: payment_method, operator: eq, value: Card }

      - kind: standalone
        name: discount_code
        inputType: short-text
        label: Discount code
        # Take the discount code out when paying with a gift card
        visibleWhen: { field: payment_method, operator: neq, value: Gift Card }
```

OR composition — show shipping address for several delivery options:

```yaml
forms:
  - id: 3
    name: checkout
    title: Checkout
    submitTo: { table: orders }
    fields:
      - kind: standalone
        name: delivery_method
        inputType: select
        options:
          - { value: Standard, label: Standard }
          - { value: Express, label: Express }
          - { value: Overnight, label: Overnight }
          - { value: Pickup, label: Pickup }

      - kind: standalone
        name: shipping_address
        inputType: long-text
        visibleWhen:
          or:
            - { field: delivery_method, operator: eq, value: Standard }
            - { field: delivery_method, operator: eq, value: Express }
            - { field: delivery_method, operator: eq, value: Overnight }
```

Nested AND inside OR — show a B2B-only field for invoice or wire transfer when company size is at least 50:

```yaml
- kind: standalone
  name: vat_id
  inputType: short-text
  visibleWhen:
    or:
      - and:
          - { field: payment_method, operator: eq, value: Invoice }
          - { field: company_size, operator: gte, value: 50 }
      - and:
          - { field: payment_method, operator: eq, value: Wire }
          - { field: company_size, operator: gte, value: 50 }
```

### Live conditions in the browser (hosted forms and their embeds)

The rules above are enforced twice, and the two enforcements must agree. The **server** is the
authority: on every submission and every step advance it evaluates `visibleWhen` against the
submitted values, drops the answers of hidden fields, skips their `required` check, and applies
`requiredWhen` (APP-FORMS-026 to 035 exercise it over the submissions API). The **browser** must
show the submitter the same form the server will judge: a field whose rule is false must not be on
screen, must not block the submit, and must not be posted.

The browser contract, on a hosted form (`/forms/<name>`), a page that embeds it with
`{ type: form, formRef }`, and a dialog that wraps it with `{ type: dialog, formRef }`:

- **Hidden by condition.** The field's `.form-field` wrapper carries the `hidden` attribute and
  `data-condition-hidden="true"`, and every control inside it is `disabled`. A disabled control is
  left out of `FormData` and barred from constraint validation by the browser itself, so the
  "hidden fields are not posted and not validated" rule holds by construction rather than by a
  second list kept in sync. When the rule turns true again, both attributes are removed and the
  controls are re-enabled, keeping whatever the submitter had typed.
- **`requiredWhen`.** The control's `required` attribute is toggled live, so the form's own inline
  validation blocks the submit exactly while the rule is true. `requiredWhen` wins over
  `required: true`, as on the server.
- **Evaluated on every change**, from the same snapshot of the form's values that the submission
  payload is built from, so what is evaluated is what is sent.
- **Server-rendered initial state.** The page is served with the attributes already applied,
  evaluated against the form's resolved prefill (`prefill` map, `$query` defaults, literal
  `defaultValue`). A visitor without JavaScript sees the same form the server will judge, and a
  field that starts hidden never flashes on screen before the runtime binds.
- **Multi-step.** A condition may reference a field answered on an earlier step: each step is
  rendered against the answers collected so far, and the browser keeps evaluating as the submitter
  moves between steps.
- **Parity.** The browser evaluates the operator catalog below exactly as the server does — same
  operators, same string comparison for `eq`/`neq`/`in`/`notIn`, same numeric-then-date coercion
  for `gt`/`gte`/`lt`/`lte`, same "absent" definition for `empty`/`notEmpty`. A rule the two sides
  disagree on is a defect, never a configuration choice.

`disabledWhen` is not part of this contract: a hosted form field refuses it (see
"`disabledWhen` on hosted forms" below).

Two limitations, both deliberate and both documented rather than hidden:

- **A rule that references a `hidden: true` field is evaluated on the server only.** A config-hidden
  field is never sent to the browser as an input (it is either absent or a locked hidden input), so
  the browser cannot see a value to evaluate against. Such a rule still decides what is stored; it
  simply does not change what is on screen.
- **A checkbox on a single-page form is posted as `on` when checked and not at all when unchecked.**
  A rule on a checkbox therefore compares against `on` (`{ field: has_company, operator: eq, value: on }`),
  not against `true`. A multi-step form's step advance sends the checkbox as `true`/`false`, so the
  same rule does not read identically across the two layouts.

### Operator Catalog

| Operator                 | Applies to    | Semantics                                   |
| ------------------------ | ------------- | ------------------------------------------- |
| `eq`                     | any           | strict equality                             |
| `neq`                    | any           | not equal                                   |
| `contains`               | string, array | substring or membership                     |
| `empty`                  | any           | value is `null`, `undefined`, `""`, or `[]` |
| `notEmpty`               | any           | inverse of `empty`                          |
| `gt`, `gte`, `lt`, `lte` | number, date  | numeric/date comparison                     |
| `in`                     | any           | value matches one of an array               |
| `notIn`                  | any           | inverse of `in`                             |

### Answer recall

A later question can quote an earlier answer: `{{first_name}}` in a field's `label` or `helpText`, or in a step's `title` or `description`, prints the answer given to the field named `first_name`. It uses the field names of the calculation grammar ([calculation-fields.md](./calculation-fields.md)), with nothing but a field name between the braces. The text follows the answer as it is typed or changed, on a single-page form and across the steps of a multi-step one, and a page opened with a `$query` prefill prints it before any script runs. What is printed is the answer as the respondent saw it: a choice prints its option's label rather than its stored value, several choices print their labels joined by commas, and a field not answered yet prints nothing. A `$t:` key is translated first and the answer put in its place afterwards, so a translation carries the braces too.

Only an answer with text to print can be recalled: a text, an address, a phone number, a number (a scale and a rating among them), a date or time, a calculation, or one or several chosen options (a ranking prints its options in order, joined by commas). A matrix, an attachment or any file, a checkbox and a signature are refused when the config is read, naming the kind of answer, since each would print nothing a reader could use, and a signature would print its image's data. A recall may not stand inside the address of a markdown link or image (`[our site]({{website}})`): an answer is never turned into an address, so such a link could only lead nowhere, and the config is refused rather than drawing a dead link ([DEC-1375](../../decisions.md)).

A recalled answer is always printed as text. Markup, a script or inline markdown typed into an answer is shown as the characters typed, never interpreted, in a label and in a help text alike. Recall changes only what the page shows: the submission is the same. Wherever the label stands for the question, it stands with its answers in place: the accessible name of the control, which follows the visible label as the answer changes; the summary screen of a one-question form; and the field error of a refused submission, which names the field by its label with the answer posted in the same submission put in its place. A name between the braces that is not a field of the form, or that names the field carrying the text, is refused when the config is read, naming the form, the field and the name.

```yaml
fields:
  - { kind: standalone, name: first_name, inputType: short-text, label: Your first name }
  - kind: standalone
    name: dietary_needs
    inputType: long-text
    label: 'Thanks, {{first_name}}. Any dietary needs we should plan for?'
    helpText: 'We will print {{first_name}} on your badge.'
```

### A calculation under a condition

A calculation ([calculation-fields.md](./calculation-fields.md)) may change with the answers: `cases` lists conditions, each with its own formula, and the first case whose `when` holds gives the value; when none holds, the calculation's own `formula` does. A `when` is a condition of the same language as `visibleWhen`, `and` and `or` included. This is the logic action of a form builder ("when the delivery is express, the fee is 12") without a second language: the formula is the calculation grammar, the condition is the condition grammar, and the browser and the server evaluate both the same way. The browser shows the value as the answers change; the server computes it again from the answers it receives, stores it, fills it when none was sent and refuses a submission whose value is not the one its answers give, naming the field by its label. A case reading a field the form does not have, naming the calculation itself, a helper outside the number family, or two calculations that read each other through their cases is refused when the config is read, naming the form, the calculation and the name ([DEC-1382](../../decisions.md)).

```yaml
forms:
  - id: 1
    name: cake-order
    title: Order a cake
    submitTo: { table: orders }
    fields:
      - { kind: standalone, name: order_total, inputType: number, label: Order total }
      - kind: standalone
        name: delivery
        inputType: radio
        label: Delivery
        options: [{ value: standard, label: Standard }, { value: express, label: Express }]
      - kind: calculation
        name: delivery_fee
        label: Delivery fee
        format: currency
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

### A field turned on by a condition, and input masks

`enabledWhen` keeps a field on screen while turning it off: while its condition does not hold, the field is drawn disabled with whatever it holds, nothing it holds is sent, and its `required` does not apply; when the condition holds, it can be filled again and keeps what was typed. The server applies the same rule to the answers it receives, so an answer posted for a field that is off is not stored. It is written as the condition under which the field is open, and it has a server rule ([DEC-1383](../../decisions.md)).

`mask` gives a text or phone question a fixed format. In a mask `#` is a digit, `@` a letter, `*` a letter or a digit, `\` makes the next character literal, and every other character is written for the respondent: with `mask: '## ## ## ## ##'`, typing `0639985678` shows `06 39 98 56 78`, and a character that does not fit is not taken. The format is printed under the field, in its description, so a screen reader reads it with the question, and a mask of digits only brings up a numeric keyboard. The answer is stored as shown, literals included. The server refuses an answer that does not fill the whole mask, naming the field by its label and the format, never repeating what was posted. Without JavaScript the browser holds the answer to the same format before it posts it. A mask is refused when the config is read on a question that is not text or a phone number, when it holds no `#`, `@` or `*`, and when it is longer than 64 characters.

- **Every control is turned off alike**: a Select or a date field that `enabledWhen` turns off is drawn disabled, its trigger announced as disabled and not opened, exactly as a text box is; a control that looks open while its answer is dropped would lose what the respondent chose.
- **An edit keeps what the field held**: an edit saved while `enabledWhen` turns a field off does not send it, so the submission holds no answer for it and the column the field writes keeps its value, as for a field `visibleWhen` hides. Nothing the form does not ask is erased.
- **A recall of a field that is off reads as an empty answer**: `{{vat_number}}` prints nothing while the VAT number is off, and `{{vat_number|your VAT number}}` prints its fallback, even though the box still shows what was typed, since that value is not part of the answer. The served page reads it the same way, a prefilled value of a field that is off included (APP-FORMS-574).
- **A mask is checked at each step**: on a multi-step form a step holding a masked answer that does not fill its mask is not left; the field says the format it expects, as the final submit does.
- **The refusals speak the page's language**: the refusal of an answer outside its mask and of a calculation another case would give are written in the language the form was served in, naming the field by its label (`form.maskRefused`: "{label} must be written in the format {mask}", « Saisissez {label} au format {mask} »; `form.calculationDisagrees`: "{label} does not agree with the value computed from the other answers", « {label} ne correspond pas à la valeur calculée à partir de vos autres réponses »).
- **A country code is a literal of the mask**: a browser's autofill may offer a number with its country code, as `+33639985678`; under `## ## ## ## ##` its digits fill the pairs in order (`33 63 99 85 67`). A form that expects the code writes it in the mask, as `+33 # ## ## ## ##`, and the same autofill reads `+33 6 39 98 56 78`.
- **The mask follows the caret**: a character typed in the middle of a masked answer is written there and the caret stays after it, and a word composed with an input method is formatted once it is ended.

```yaml
forms:
  - id: 1
    name: trade-account
    title: Open a trade account
    submitTo: { table: orders }
    fields:
      - kind: standalone
        name: has_vat_number
        inputType: radio
        label: Do you have a VAT number?
        options: [{ value: yes, label: Yes }, { value: no, label: No }]
      - kind: standalone
        name: vat_number
        inputType: short-text
        label: VAT number
        required: true
        mask: 'FR## #########'
        enabledWhen: { field: has_vat_number, operator: eq, value: yes }
      - { kind: standalone, name: phone, inputType: phone, label: Phone, mask: '## ## ## ## ##' }
```

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                      | Status |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-FORMS-026 | `visibleWhen` evaluates `{ field, operator, value }` on the server and drops the field from the submitted payload when false (the on-screen half is APP-FORMS-209)                                                             | ✅     |
| APP-FORMS-027 | `visibleWhen` supports `and: [Rule, ...]` composition (all sub-rules must be true); a field whose composite rule is false is served with its wrapper marked `data-condition-hidden="true"`                                     | ✅     |
| APP-FORMS-028 | `visibleWhen` supports `or: [Rule, ...]` composition (any sub-rule may be true); `and` and `or` may be nested                                                                                                                  | ✅     |
| APP-FORMS-029 | `requiredWhen` makes a field required only when its rule evaluates true; an otherwise-optional field becomes required only at that moment                                                                                      | ✅     |
| APP-FORMS-030 | The server refuses to start on a hosted form field carrying `disabledWhen`, the message saying the key has been removed and naming `visibleWhen`; the same form rewritten with `visibleWhen` starts                            | ✅     |
| APP-FORMS-031 | Hidden fields (via `visibleWhen` returning false) are excluded from validation: a `required: true` field that is hidden does not block submission                                                                              | ✅     |
| APP-FORMS-032 | The condition operators `eq`, `neq`, `contains`, `empty`, `notEmpty`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn` are all supported and behave per the catalog                                                                     | ✅     |
| APP-FORMS-033 | A rule that references an unknown field name (`{ field: typo, operator: eq, value: 1 }`) fails app schema validation with an error naming the form and the typo                                                                | ✅     |
| APP-FORMS-034 | An operator inappropriate for the referenced field type (e.g. `gte` on a single-line-text field) fails app schema validation with a clear type-mismatch error                                                                  | ✅     |
| APP-FORMS-035 | When a field is BOTH hidden by `visibleWhen` AND has a non-null `defaultValue`, the value is NOT submitted (visibleWhen wins; hidden-by-condition is treated as "not part of this submission")                                 | ✅     |
| APP-FORMS-209 | On a single-page hosted form, a field whose `visibleWhen` is false is hidden on load, appears when the submitter picks the value the rule names, and disappears again when they pick another                                   | ✅     |
| APP-FORMS-210 | A `required` field hidden by `visibleWhen` does not block the submit, and the same field blocks it while it is visible and empty                                                                                               | ✅     |
| APP-FORMS-211 | A value typed into a field that is then hidden by its `visibleWhen` is neither posted by the browser nor stored                                                                                                                | ✅     |
| APP-FORMS-212 | `requiredWhen` switches the control's `required` state live as the submitter changes the field it references                                                                                                                   | ✅     |
| APP-FORMS-213 | The server-rendered page already carries each field's condition state, evaluated against the `$query` prefill, so the form reads correctly before any script runs                                                              | ✅     |
| APP-FORMS-214 | Conditions stay live on a page that embeds the form with `formRef`, and on a multi-step form a field can depend on an answer given on an earlier step                                                                          | ✅     |
| APP-FORMS-449 | A field label carrying `{{first_name}}` prints the answer given to `first_name` and follows it as the respondent types, printing nothing while the field is empty                                                              | ✅     |
| APP-FORMS-450 | A recalled answer holding markup or a script is printed as the characters typed, in a label and in a help text, and nothing it holds runs                                                                                      | ✅     |
| APP-FORMS-451 | On a multi-step form a later step's title and description print an answer given on an earlier step, and the page served with a `$query` prefill already prints it before any script runs                                       | ✅     |
| APP-FORMS-452 | A recalled choice prints the chosen option's label, not its stored value, and several choices print their labels joined by commas                                                                                              | ✅     |
| APP-FORMS-453 | A `{{name}}` that is not a field of the form, or that names the field carrying it, is refused when the config is read, the message naming the form, the field and the name                                                     | ✅     |
| APP-FORMS-487 | A question whose label recalls an answer keeps an accessible name equal to its visible label as the answer changes, for a multi-select drawn as chips and for a radio question of a one-question form                          | ✅     |
| APP-FORMS-488 | The summary screen of a one-question form prints each question's label with the recalled answer in place, never a `{{name}}`                                                                                                   | ✅     |
| APP-FORMS-489 | A `{{name}}` inside the address of a markdown link or image, as in `[our site]({{website}})`, is refused when the config is read, the message naming the form, the field and the name                                          | ✅     |
| APP-FORMS-490 | A `{{name}}` naming a field whose answer has no text to print (a matrix, an attachment, a checkbox or a signature) is refused when the config is read, the message naming the form, the field, the name and the kind of answer | ✅     |
| APP-FORMS-491 | A refused submission's field error names a field whose label recalls an answer by that label with the answer posted in its place, never a `{{name}}`                                                                           | ✅     |
| APP-FORMS-518 | A calculation with `cases` shows the value of the first case whose condition holds, or its own formula when none does, and follows the answers as they change, before anything is sent                                         | ✅     |
| APP-FORMS-519 | The server stores the value the answers' case gives, fills it when none is sent, and refuses with 400 a value another case would give, naming the calculation by its label, and nothing is stored                              | ✅     |
| APP-FORMS-520 | A case reading an answer given on an earlier step of a multi-step form, or filled from the link with `$query`, gives its value on the page and in the stored submission                                                        | ✅     |
| APP-FORMS-521 | An edit link saved unchanged keeps the case's value, and changing the answer the case reads stores the other case's value; a resumed draft shows the case's value and stores it                                                | ✅     |
| APP-FORMS-522 | A case reading a field the form does not have, naming its own calculation, using a helper outside the number family, or forming a cycle with another calculation is refused when the config is read, naming each               | ✅     |
| APP-FORMS-523 | A field with `enabledWhen` is drawn disabled, keeping its value and not sent, while its condition does not hold, and can be filled when it holds; the page is served with that state already set from a `$query` prefill       | ✅     |
| APP-FORMS-524 | A required field that `enabledWhen` turns off does not block the submit, and the server does not store an answer posted for a field that is off, while one posted for a field that is on is stored                             | ✅     |
| APP-FORMS-525 | A masked field writes the mask's characters as the respondent types, takes no character that does not fit, stores the answer as shown, prints the format in its description, and brings a numeric keyboard for digits          | ✅     |
| APP-FORMS-526 | An answer posted to a masked field that does not fill the mask, holds a letter where a digit goes, or runs past it is refused with 400 naming the field by its label and the format, never repeating what was posted           | ✅     |
| APP-FORMS-527 | An edit link shows a masked answer as stored and keeps it when saved unchanged, a masked field revealed by `visibleWhen` formats what is typed, and without JavaScript an answer outside the format is held before posting     | ✅     |
| APP-FORMS-528 | A mask on a question that is not text or a phone number, a mask with no `#`, `@` or `*`, and an `enabledWhen` reading a field the form does not have or the field itself are refused when the config is read, naming each      | ✅     |
| APP-FORMS-542 | A recall may carry a fallback the author writes after a vertical bar, printed while the answer is empty: in the served page, the live label, its name and a refusal                                                            | ✅     |
| APP-FORMS-547 | A digit typed in the middle of a masked answer is written there with the caret kept after it, and a word composed with an input method is formatted once it is ended, not while it is composed                                 | ✅     |
| APP-FORMS-552 | A Select or a date field that `enabledWhen` turns off is drawn disabled, its trigger disabled for assistive technology, and enabled again when the condition holds, as served and live                                         | ✅     |
| APP-FORMS-553 | The refusal of an answer outside a mask and of a calculation another case would give is written in the language the form was served in, naming the field by its label                                                          | ✅     |
| APP-FORMS-554 | A step of a multi-step form holding a masked answer that does not fill its mask is not left, the field naming the format, and the form moves on once it is filled                                                              | ✅     |
| APP-FORMS-574 | A recall of a field `enabledWhen` turns off prints its fallback, or nothing without one, as served and live, though the box shows what was typed                                                                               | ✅     |
| APP-FORMS-628 | A multiple-choice question drawn as removable chips that a condition turns off opens once its condition holds, is operated by keyboard, sends its answer, and is served open from a link answering the condition               | ✅     |
| APP-FORMS-630 | A multiple-choice question drawn as removable chips that a condition hides with nothing chosen appears once its condition holds, and hides again when it does not                                                              | ✅     |
| APP-FORMS-631 | A multiple-choice question drawn as removable chips that a condition requires shows its required mark once its condition holds, and a send leaving it empty is refused under it                                                | ✅     |
| APP-FORMS-632 | A rich-text question follows a condition that shows, requires or opens it, as the answers change                                                                                                                               | ✅     |
| APP-FORMS-633 | A signature question that a condition requires shows its required mark once its condition holds, and a send without a signature is refused under it                                                                            | ✅     |

### `disabledWhen` on hosted forms

`sovrium validate` and `sovrium start` refuse `disabledWhen` on a form declared under `forms`, the
message naming the field and `visibleWhen` ([DEC-874](../../decisions.md)). `visibleWhen` is the rule
that keeps a field out of a submission. `APP-FORMS-030` asserts the `start` refusal.

The in-page `crud-form` data component is a different renderer and does apply `disabledWhen` (see
[data-form.md](../pages/data-components/data-form.md)), as do buttons, button fields and row actions.
A field of a hosted form turned off by a condition is `enabledWhen` (see "A field turned on by a
condition, and input masks" above), which has its own server rule.

### Validation Errors (illustrative messages)

- `forms[0] "order" fields[1] "shipping_address": visibleWhen references unknown field "delivery_methode"`
- `forms[2] "checkout" fields[3] "shipping_address": visibleWhen.or[0] uses operator "gte" on field "delivery_method" of type "select" — gte requires a numeric or date field`

### Implementation References

- **Schema**: `src/domain/models/app/forms/visible-when.ts` — `VisibleWhenConditionSchema` and its operator catalog
- **Schema**: `src/domain/models/app/forms/form-field-props.ts` — `visibleWhen` and `requiredWhen` on `commonFieldProps`, shared by every field kind in `src/domain/models/app/forms/fields/`
- **Server evaluator**: `src/domain/models/app/forms/visible-when-evaluator.ts` — the single definition of each operator; the browser runtime mirrors it
- **Server drop rule**: `src/application/use-cases/forms/submit-form-field-shaping.ts` — `stripHiddenFields`
- **Browser runtime**: `src/presentation/render/forms/form-runtime.tsx` with `form-runtime-conditions.ts` — the inline script every hosted form and `formRef` embed mounts; it applies `visibleWhen` and `requiredWhen` live (APP-FORMS-027, 209 to 214) and deliberately applies no `disabledWhen`
- **SSR**: `src/presentation/render/forms/form-field-resolver.ts` and `form-field-elements.tsx` — where the initial condition state is computed and written onto each field wrapper
- **Answer recall**: `src/presentation/render/forms/form-field-text.ts` (where a label and a help text are resolved for the page), `form-renderer-multi-step.tsx` (step titles and descriptions) and the browser runtime above, which keeps them in step with the answers; the field-name check sits with the other load-time rules in `src/domain/models/app/forms/forms-validation.ts`
- **Schema (cases and masks)**: `src/domain/models/app/forms/fields/calculation.ts` (`cases`), `src/domain/models/app/forms/fields/standalone.ts` and `fields/table-bound.ts` (`enabledWhen`, `mask`, `FormFieldMaskSchema`)
- **Related**: [fields.md](./fields.md) — base field shape these rules attach to
- **Related**: [../pages/data-components/data-form.md](../pages/data-components/data-form.md) — inline-form mode shares this rule engine
