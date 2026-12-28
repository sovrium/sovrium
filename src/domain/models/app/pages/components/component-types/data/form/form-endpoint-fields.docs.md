# Endpoint Form Fields

> The controls and rules a field of an endpoint form states for itself: switch, star rating, help text, required, minimum and maximum length, and the password rule.

Use when the person asks: "add a newsletter switch to the preferences form", "ask for a satisfaction rating out of five", "the new password must be at least 12 characters", "explain under the field what it does".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: password
    path: /account/password
    components:
      - type: form
        endpoint:
          url: /api/auth/change-password
          method: POST
          responseEnvelope: better-auth
          submitLabel: Change password
        fields:
          - field: currentPassword
            control: password
            label: Current password
            autocomplete: current-password
            required: true # stops a submit while empty
          - field: newPassword
            control: password
            label: New password
            autocomplete: new-password # shows the app's password rule as help text
            minLength: 12
      - type: form
        endpoint: { url: /api/forms/preferences/submissions, method: POST, submitLabel: Save } # a form of your app
        fields:
          - field: paperInvoices
            control: switch # posts true or false
            label: Paper invoices
            description: We post a printed copy of every invoice to your billing address.
          - { field: satisfaction, control: rating, label: How was it?, max: 5 }
```

## Constraints

- A form on `/api/auth/change-password` declares only the fields that route takes.
- `control: switch` posts `true` or `false`.
- `control: rating` posts a rank from 1 to `max`: 5 by default, up to 10.
- A field's `description` is drawn as help text under any control.
- `required: true` stops a submit while the field is empty. `minLength` and `maxLength` bound a `text`, `email`, `password` or `textarea` control. The reason is drawn under the field.
- A `new-password` field shows the app's password rule as help text. With `better-auth`, a wrong current password is marked on the `current-password` field.
- Refused when the config is read: `minLength` or `maxLength` on another control, or a minimum above the maximum.
- Refused: `max` on any control but `rating`.
- The form itself (URL, method, toasts): **Endpoint Forms**.

## Prove it live

On `/account/password`, type an 8-character new password and press Change password: the form is not sent, and the reason shows under New password.
