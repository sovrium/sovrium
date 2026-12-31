# Endpoint Forms

> A `form` with an `endpoint` posts its fields as JSON to a URL you name instead of writing a table: its submit button, sending on change, the toasts that follow, and closing the dialog it sits in.

Use when the person asks: "a form that saves my display name", "save the setting as soon as I flip the switch", "close the invite dialog after sending", "show the server's error under the right field".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: form
        endpoint:
          url: /api/account/display-name
          method: POST # or PUT, PATCH
          submitLabel: Save
          submitVariant: secondary # a quieter button, for a page of several forms
          onSuccess: { type: toast, variant: success, message: Name saved }
          onError: { type: toast, variant: destructive, message: Could not save the name }
        fields:
          - { field: name, control: text, label: Display name } # every field states its control
```

## Constraints on the answer

- A refusal whose body lists `errors: [{ field, message }]` marks those fields with their messages instead of showing the toast.
- `responseEnvelope` (`sovrium` by default, or `better-auth`) says how the answer is read.
- After a successful submit, every element of the page that reads what the form changed shows the change.
- The form has no column to borrow from, so every field states its own `control`, rules and default: **Endpoint Form Fields**, **Prefilled, Hidden and Read-Only Fields**.
- Its parts and sections: **Laying Out a Form**, **Styling a Form by Part**.

## Constraints on sending on change

- `submitOn: change` sends the form the moment a switch turns or a select changes, and once typing pauses in a text control. It draws no submit button. Keep the default, `submit`, for a name, an address or a password.
- Refused: `submitLabel`, `submitVariant` or `onSuccess.reset` beside `submitOn: change`. Remove it.
- A refused switch or select goes back to its last saved state. A typed value stays, to be corrected.

## Constraints in a dialog

- In a `dialog`, `onSuccess: { type: toast, message: Invitation sent, close: true, reset: true }` closes it after a successful submit and empties the fields for the next entry. A failed submit keeps the dialog open.
- Refused: `close` or `reset` beside `reload`, which brings the form back empty anyway.
- Refused: `reset` on a `fetch` button. Only a form has fields to clear.

## Prove it live

Open `/settings`, type a name and press Save: the "Name saved" toast shows, and a reload shows the new name.
