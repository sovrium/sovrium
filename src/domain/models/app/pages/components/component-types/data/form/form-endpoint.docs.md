# Endpoint Forms

> A `form` that posts its fields to a URL you name: its submit button or sending on change, its switch, star and help-text controls, the password rule, the required and length rules each field states, and prefilling from the caller's own session.

A form with an `endpoint` posts its fields as a JSON body to a URL you name, instead of writing a table. It has no column to borrow from, so every field states its own `control`, rules and default.

```yaml
- type: form
  endpoint:
    url: /api/account/display-name
    method: POST # or PUT, PATCH
    submitLabel: Save
    submitVariant: secondary # a quieter button, for a page of several forms
    onSuccess: { type: toast, variant: success, message: Name saved }
    onError: { type: toast, variant: destructive, message: Could not save the name }
  fields:
    - { field: name, control: text, label: Display name }
```

A refusal whose body lists `errors: [{ field, message }]` marks those fields with their messages instead of showing the toast. `responseEnvelope` (`sovrium` by default, or `better-auth`) says how the answer is read. After a successful submit, every element of the page that reads what the form changed shows the change. Its parts and sections are on **The Form Component**.

## Sending on change

`submitOn: change` sends the form the moment a switch turns or a select changes, and once typing pauses in a text control. It draws no submit button. Keep the default, `submit`, for a name, an address or a password.

```yaml
- type: form
  endpoint:
    url: /api/auth/update-user
    method: POST
    responseEnvelope: better-auth
    submitOn: change
    onSuccess: { type: toast, variant: success, message: Preference saved }
  fields:
    - field: notifyWeeklyDigest
      control: switch
      label: Weekly summary
      defaultValue: $session.notifyWeeklyDigest
```

:::details When sending on change is refused or reverts

- `submitLabel`, `submitVariant` or `onSuccess.reset` beside `submitOn: change` is refused. Remove it.
- A refused switch or select goes back to its last saved state. A typed value stays, to be corrected.

:::

## Closing the dialog and clearing the form

In a dialog, `onSuccess.close: true` closes it after a successful submit, and `reset: true` empties the fields for the next entry. A failed submit keeps the dialog open.

```yaml
- type: dialog
  props: { id: invite-dialog, title: Invite a member }
  children:
    - type: form
      endpoint:
        url: /api/auth/organization/invite-member
        submitLabel: Send the invitation
        onSuccess:
          { type: toast, variant: success, message: Invitation sent, close: true, reset: true }
      fields:
        - { field: email, control: email, label: Email }
```

:::details When `close` or `reset` is refused

- Both are refused beside `reload`, which brings the form back empty anyway.
- `reset` on a `fetch` button is refused: only a form has fields to clear.

:::

## Switches, ratings and help text

`control: switch` posts `true` or `false`. `control: rating` posts a rank from 1 to `max` (5 by default, up to 10). A field's `description` is drawn as help text under any control.

```yaml
- type: form
  endpoint: { url: /api/preferences, method: POST, submitLabel: Save }
  fields:
    - { field: newsletter, control: switch, label: Monthly newsletter, defaultValue: true }
    - { field: satisfaction, control: rating, label: How was it?, max: 5 }
    - field: paperInvoices
      control: switch
      label: Paper invoices
      description: We post a printed copy of every invoice to your billing address.
```

## Required fields and length rules

`required: true` stops a submit while the field is empty. `minLength` and `maxLength` bound a `text`, `email`, `password` or `textarea` control. The reason is drawn under the field.

```yaml
- type: form
  endpoint:
    url: /api/auth/change-password
    method: POST
    responseEnvelope: better-auth
    submitLabel: Change password
  fields:
    - {
        field: currentPassword,
        control: password,
        label: Current password,
        autocomplete: current-password,
        required: true,
      }
    - {
        field: newPassword,
        control: password,
        label: New password,
        autocomplete: new-password,
        minLength: 12,
      }
```

A `new-password` field shows the app's password rule as help text. With `better-auth`, a wrong current password is marked on the `current-password` field.

:::details When a rule is refused

- `minLength` or `maxLength` on another control, or a minimum above the maximum, is refused when the config is read.
- `max` on any control but `rating` is refused.

:::

## Prefilling a form

`defaultValue` opens a field on a value. `$session.<field>` reads the caller's own `email`, `name`, `role` or `id`, filled in the browser so a cached page names nobody. A `select` with no default holds its first option.

```yaml
- type: form
  endpoint: { url: /api/invitations, method: POST, submitLabel: Send the invitation }
  fields:
    - { field: invitedBy, control: text, label: Invited by, defaultValue: $session.name }
    - field: locale
      control: select
      label: Language
      defaultValue: fr
      options: [{ value: en, label: English }, { value: fr, label: Français }]
```

## Hidden and read-only fields

`hidden: true` sends a field without drawing it. `readOnly: true` draws it without letting anyone change it. Both work on table and endpoint forms, and both still send their value.

```yaml
- type: form
  endpoint: { url: /api/tables/checkins/records, method: POST, submitLabel: Check in }
  fields:
    - { field: member_email, control: email, hidden: true, defaultValue: $session.email }
```

:::details Hidden and read-only limits

- A field that is `hidden` and `required` needs a `defaultValue`, or the config is refused. Give it one, or drop `required`.
- Neither key protects data: anyone can change what a browser sends. Guard the data with table permissions or your route's checks.

:::
