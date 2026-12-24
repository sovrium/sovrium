# Form Error Messages

> What a respondent reads when a submission fails, with `onError`, and rewording any built-in refusal per language with `sovrium.form.<key>`.

Use when the person asks: "change the error message when the form fails", "translate 'This field is required' into French", "say registrations open soon instead of not open yet".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
languages:
  default: fr
  supported: [{ code: fr, label: Français }]
  translations:
    fr:
      sovrium.form.aboveMaxNamed: 'Pas plus de {max} pour {label}'
      sovrium.form.notYetOpen: 'Les inscriptions ouvrent bientôt'
forms:
  - id: 1
    name: contact
    title: Contact
    submitTo: { storeSubmission: true }
    fields: [{ kind: standalone, name: email, inputType: email, required: true }]
    onError: { type: message, message: Something went wrong saving your request. Please try again. }
```

<!-- sovrium:options FormOnErrorSchema -->

## Constraints

- Without `onError`, a toast reads "Submission failed."
- When the table refuses the row for a reason no single answer explains (a check over several or computed columns), the form shows your `message` instead of "The submission could not be stored.", with answers kept.
- A refused field still shows its own reason under it; `onError` adds a summary, so write it as one. A submit stopped in the browser shows your `message`, never the default.
- Refusals the engine names itself (a field under its label, a closed form, a limit) keep their own words; reword them per language. French is built in.
- Refused when read, naming the nearest key: a misspelt key or a placeholder the message does not take. Refused: the old `sovrium.forms.notYetOpen`; rename it `sovrium.form.notYetOpen`.
- A field's own `takenMessage` wins over `form.takenNamed`.

## Keys and placeholders

- `{label}` only: `form.requiredNamed` (is required), `form.takenNamed` (is already in use), `form.notAcceptedNamed`, `form.optionNotOfferedNamed`, `form.recordMissingNamed`, `form.invalidNumberNamed`, `form.wholeNumberNamed`, `form.invalidEmailNamed`, `form.invalidUrlNamed`, `form.invalidPhoneNamed`, `form.invalidDateNamed`, `form.rankEachOnceNamed`, `form.matrixOffersNamed`, `form.matrixRowMissingNamed`.
- `{label}` and `{min}`: `form.belowMinNamed`, `form.tooShortNamed`. `{label}` and `{max}`: `form.aboveMaxNamed`, `form.tooLongNamed`.
- `{label}` and `{mask}`: `form.maskRefused`. `{label}` and `{value}`: `form.filledNotOfferedNamed`.
- None: `form.required` (This field is required), `form.notYetOpen` (This form is not open yet).

## Prove it live

Send the form empty on a French page: the email field reads its French refusal under it.
