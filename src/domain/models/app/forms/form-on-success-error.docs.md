# Form Success & Error Handling

> What the submitter sees once the submission commits, the buttons that follow it, and the values it can quote.

Use when the person asks: "show a thank-you page after the form", "send them to the thank-you page with their reference", "keep the dialog open to add another", "a Submit another button".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: ingredients
    fields:
      [
        { id: 1, name: name, type: single-line-text },
        { id: 2, name: supplier, type: single-line-text },
      ]
forms:
  - id: 1
    name: add-ingredient
    title: Add an ingredient
    submitTo: { table: ingredients }
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: supplier }
    onSuccess:
      type: successPage # successPage, redirect, reset, toast, message
      title: Ingredient added
      showSummary: true # submitted values, minus hidden and unreadable fields
      toast: { message: Saved }
      close: false # keep the holding dialog open
      actions:
        - { label: Add another, action: reset }
        - { label: Back to stock, action: navigate, url: '/stock?added=$record.id' }
```

<!-- sovrium:options FormOnSuccessSchema -->

<!-- sovrium:options SuccessPageActionSchema -->

## Constraints

- Without `onSuccess`, a toast reads "Submitted." `reset` clears the form, keeping `preserveFields`; `toast` leaves the filled form; on a multi-step form prefer a success page with a `reset` action, since `reset` stays on the current step.
- Order: the toast, then the close, then the type. `close` unset: a form writing a record closes its dialog, one writing none leaves it open.
- A redirect within this site shows the toast where it lands; to another site it waits two seconds.
- The first action button uses the default variant, the others `outline`; style them with `design.components.button`.
- Refused: a `toast` on `type: toast` or beside a reset's own `message`; `close: true` beside a success page; an address that is not `http://`, `https://` or a site path (`javascript:`, `data:`, `mailto:`, `//…`). Write the scheme out; a variable cannot supply it. The same holds for button `url`s, `buttonHref`, a closed form's link, `navigate` and `redirect`.
- An address carrying a user name or password sends the visitor to the home page.
- Variables: `$submission.id` (empty without a ledger row), `$record.id` (empty without a bound table), `$record.<column>` (only a column the submitter supplied), `$form.<field>`. Percent-encoded in an address, plain text in copy. Empty when nothing resolves; the redirect still fires.
- Quote an answer only in the path or query: a host quoting an answer goes to the home page, and `sovrium validate` warns.
- Without JavaScript, the page returns with the success page, or each refused field marked and answers kept.
- Endings by answer and answer copies: **Form Endings**. Failure wording: **Form Error Messages**.

## Prove it live

Add an ingredient in its dialog: Saved shows, the dialog stays open, and Add another clears it.
