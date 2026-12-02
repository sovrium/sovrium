# Form Success & Error Handling

> What the submitter sees once the submission commits, and what they see when it does not.

`onSuccess` decides what the submitter sees once the answer is stored. `onError` decides what they see when it is not.

```yaml
forms:
  - id: 1
    name: contact
    title: Contact Sales
    submitTo: { table: leads }
    fields:
      - { kind: table-field, column: email, required: true }
    onSuccess:
      type: successPage
      title: Thank you
      message: We received your message and will reply within one business day.
    onError:
      type: message
      message: Something went wrong saving your request. Please try again.
```

Without `onSuccess`, a toast reads "Submitted."

## `onSuccess`

| `type`        | Behaviour                                                            |
| ------------- | -------------------------------------------------------------------- |
| `successPage` | Replaces the form with a success screen                              |
| `redirect`    | Navigates away as soon as the answer is accepted                     |
| `reset`       | Clears the form for another submission, keeping any preserved fields |
| `toast`       | Shows a transient notification and leaves the filled form in place   |
| `message`     | Replaces the form with an inline message                             |

<!-- sovrium:options FormOnSuccessSchema -->

On a multi-step form, prefer a success page with a `reset` action: `reset` clears the answers but stays on the current step.

### A toast and a close beside the type

Every type may add a `toast` and a `close`. The toast shows first, then the close, then the `type`. `close` decides whether the dialog, drawer or popover holding the form closes. Left unset, a form that writes a record closes its dialog and one that writes none leaves it open.

```yaml
forms:
  - name: add-ingredient
    submitTo: { table: ingredients }
    fields:
      - { kind: table-field, column: name, required: true }
      - { kind: table-field, column: supplier }
    onSuccess:
      type: reset
      preserveFields: [supplier]
      toast: { message: Ingredient added }
      close: false # stays open for the next entry
```

A redirect to another page of this site shows the toast where it lands. A redirect to another site waits two seconds so the toast can be read.

:::details When a success is refused

- A `toast` on `type: toast`, a `toast` beside a reset's own `message`, or `close: true` beside a success page.
- An address that is not `http://`, `https://` or a path on this site, such as `javascript:`, `data:`, `mailto:` or one starting with `//`. Write the scheme out; a template variable cannot supply it. The same rule holds for button `url`s, `buttonHref`, a closed form's link, and `navigate` and `redirect` actions.
- An address carrying a user name or password sends the visitor to this site's home page. Write it without them.

:::

## Success-page actions

Each action is a button: the first in the default variant, the others `outline`. Style them with `design.components.button`.

<!-- sovrium:options SuccessPageActionSchema -->

```yaml
onSuccess:
  type: successPage
  title: Ticket received
  message: Our team has been notified.
  showSummary: true # the submitted values, minus hidden and unreadable fields
  actions:
    - { label: Submit another, action: reset }
    - { label: Back to help centre, action: navigate, url: /help }
```

Without JavaScript the form still works: the page comes back with the success page in place of the form, or with each refused field marked and the answers kept.

## Endings chosen by the answers

<!-- sovrium:options FormEndingSchema -->

`endings` lists up to 20 conditions, each with its own success, in the `visibleWhen` grammar. The server tries them in order on the stored answers. The first that holds is shown; when none does, `onSuccess` is.

:::details When an ending is refused or exposed

- A condition naming something the form does not answer is refused when the config is read, naming the form and the ending's position.
- A redirect from an ending must be written in the config, never built from an answer.
- Every ending's content is part of the form's page. Put nothing in an ending you would not show every respondent.

:::

## A copy of the answers by email

`answerCopy: true` offers a signed-in respondent with a confirmed email an unticked box, "Email me a copy of my answers". Ticked, it sends her answers to her account's address once the submission is accepted.

:::details Limits of the copy

- Nobody else is offered the box, and nothing is offered on an instance with no mail transport.
- Answers in write-only columns and hidden fields are left out. Each answer stops at 500 characters, the copy at 64 KiB.
- At most 100 copies per form per hour. Past that, the page says no copy could be sent.

:::

## Template variables

Success copy and redirect addresses can quote the submission.

| Variable           | Resolves to                                                        |
| ------------------ | ------------------------------------------------------------------ |
| `$submission.id`   | The submission ledger row id; empty when no ledger row was written |
| `$record.id`       | The bound-table row id; empty when the form has no bound table     |
| `$record.<column>` | A column of the inserted row, but only one the submitter supplied  |
| `$form.<field>`    | What the visitor entered in that field, standalone fields included |

```yaml
onSuccess:
  type: redirect
  url: /thank-you?ref=$submission.id
```

A value in an address is percent-encoded. In a title or message it is printed as text.

:::details When a variable comes out empty or is refused

- A variable with nothing to resolve becomes empty. The redirect still fires, so check the target page accepts an empty value.
- Quote an answer only in the path or the query. An address whose host name quotes an answer sends the visitor to this site's home page, and `sovrium validate` warns about it.

:::

## `onError`

`onError` covers a whole submission that failed. Without it, a toast reads "Submission failed."

When the table refuses the row for a reason no single answer explains, such as a check constraint over several columns or over a computed value, the form shows your `message` in place of the generic "The submission could not be stored.", and the answers stay in their fields. A refusal the engine names itself (a field under its label, a closed form, a limit reached) keeps its own words, which you reword per language with `sovrium.form.<key>`.

<!-- sovrium:options FormOnErrorSchema -->

A refused field still shows its own reason under it, in the form's language. `onError` adds a summary beside those reasons, so write it as a summary. A submit stopped in the browser (a required field empty) shows your `message`, never the default.

### Rewording the refusals

Write `sovrium.form.<key>` under a language in `languages.translations` to reword a message for every form. Keep to the placeholders it takes. French is built in for each.

```yaml
languages:
  translations:
    fr:
      sovrium.form.aboveMaxNamed: 'Pas plus de {max} pour {label}'
      sovrium.form.notYetOpen: 'Les inscriptions ouvrent bientôt'
```

| Key                          | Default wording (English)                                        | Placeholders         |
| ---------------------------- | ---------------------------------------------------------------- | -------------------- |
| `form.required`              | This field is required                                           |                      |
| `form.requiredNamed`         | {label} is required                                              | `{label}`            |
| `form.takenNamed`            | {label} is already in use                                        | `{label}`            |
| `form.notAcceptedNamed`      | {label} does not accept this value                               | `{label}`            |
| `form.optionNotOfferedNamed` | {label} does not offer this choice                               | `{label}`            |
| `form.recordMissingNamed`    | The record chosen for {label} no longer exists                   | `{label}`            |
| `form.belowMinNamed`         | {label} must be at least {min}                                   | `{label}`, `{min}`   |
| `form.aboveMaxNamed`         | {label} must be at most {max}                                    | `{label}`, `{max}`   |
| `form.tooLongNamed`          | {label} must be at most {max} characters long                    | `{label}`, `{max}`   |
| `form.invalidNumberNamed`    | {label} must be a number                                         | `{label}`            |
| `form.wholeNumberNamed`      | {label} must be a whole number                                   | `{label}`            |
| `form.invalidEmailNamed`     | {label} must be a valid email address                            | `{label}`            |
| `form.invalidUrlNamed`       | {label} must be a valid URL                                      | `{label}`            |
| `form.invalidPhoneNamed`     | {label} must be a valid phone number                             | `{label}`            |
| `form.invalidDateNamed`      | {label} must be a valid date                                     | `{label}`            |
| `form.maskRefused`           | {label} must be written in the format {mask}                     | `{label}`, `{mask}`  |
| `form.rankEachOnceNamed`     | {label} must rank each option once                               | `{label}`            |
| `form.matrixOffersNamed`     | {label} accepts only the rows and columns it offers              | `{label}`            |
| `form.matrixRowMissingNamed` | {label} needs an answer on every row                             | `{label}`            |
| `form.filledNotOfferedNamed` | This form filled “{value}” into {label}, which does not offer it | `{label}`, `{value}` |
| `form.notYetOpen`            | This form is not open yet                                        |                      |

:::details When a reworded message is refused or ignored

- A misspelt key, or a placeholder the message does not take, is refused when the config is read, naming the nearest known key.
- A field's own `takenMessage` wins over `form.takenNamed`.
- `sovrium.forms.notYetOpen`, the old name, is still read until 0.50.0. Rename it to `sovrium.form.notYetOpen`.

:::
