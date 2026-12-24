# Text & Choice Controls

> The text inputs a page form is built from (`input`, `input-otp`, `input-group`, `textarea`) and the `field` wrapper that labels any control; each choice control has its own article.

Use when the person asks: "add an email box to the signup form", "show € before the amount", "a box for the verification code", "label the field and say we never share it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: signup
    path: /signup
    components:
      - type: form
        endpoint: { url: /api/signups, method: POST, submitLabel: Sign up }
        children:
          - type: field
            fieldLabel: Email # names the first control inside, no id needed
            fieldDescription: "We'll never share it."
            required: true
            children: [{ type: input, inputType: email, props: { name: email } }] # name goes in props
          - {
              type: input-group,
              label: Amount,
              name: amount,
              inputType: number,
              prefix: '€',
              suffix: excl. VAT,
            }
          - { type: textarea, props: { name: message } }
```

<!-- sovrium:options type:input -->

<!-- sovrium:options type:input-group -->

<!-- sovrium:options type:textarea -->

<!-- sovrium:options type:field -->

## Constraints on names

- Put controls in a `form`, or anywhere on a page.
- Most controls take `name` in `props`, where it is not checked: a typo submits under the wrong key.
- `input-group`, `rich-text-editor`, `code-editor` and `date-range-picker` take a checked top-level `name`.
- Prefer the `fields` of a form bound to a table, which are checked against it: **The Form Component**.

## Constraints on each control

- `input` is one line. `inputType` is `text` (the default), `email`, `password`, `number`, `tel`, `url` or `search`. Placeholder, default value and required go in `props`. Reference: shadcn/ui Input.
- Refused: `inputType: one-time-code`, with a message naming `input-otp`.
- `input-otp` is the box a mailed verification code is typed into; a phone offers the code it just received. It takes only `props`, `classes`, `visibility` and `i18n`; `inputType` is refused. Reference: shadcn/ui Input OTP.
- `input-group` fuses text, icons or an action to an input's edge. An addon is never part of the value: a `€` prefix is not submitted, so the record stores `4120.00`. Reference: shadcn/ui Input Group.
- `input-group` `action: { label: Check, href: /availability }` is variant ghost, size xs by default. `addons` places icons, `kbd` hints or text at `inline-start`, `inline-end`, `block-start` or `block-end`. `control: textarea` holds a multi-line control.
- `textarea` is multi-line and grows with what is written. Reference: shadcn/ui Textarea.
- `field` labels a control and carries its description and error. `fieldError` is drawn in the destructive colour; `errors` takes a list. `orientation` is `vertical`, `horizontal` or `responsive`; `legend` makes it a fieldset. Reference: shadcn/ui Field.
- Other controls: **Rich Text and Code Editors**, **Dropdowns and Their Options**, **Type-Ahead and Native Dropdowns**, **Checkboxes, Switches and Toggles**, **Date, Range & Record Controls**.

## Prove it live

Open `/signup`: the Email label names the input, "€" sits before Amount, and sending posts `amount` without the €.
