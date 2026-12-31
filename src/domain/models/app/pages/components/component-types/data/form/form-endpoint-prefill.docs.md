# Prefilled, Hidden and Read-Only Fields

> `defaultValue` opens a form field on a value, `$session.<field>` fills in the signed-in person, `hidden` sends a value without drawing it, and `readOnly` draws it unchangeable.

Use when the person asks: "fill in my name as the inviter", "default the language to French", "send my email with the check-in without showing it", "show the reference but don't let me change it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: invite
    path: /invite
    components:
      - type: form
        endpoint: { url: /api/invitations, method: POST, submitLabel: Send the invitation }
        fields:
          - { field: invitedBy, control: text, label: Invited by, defaultValue: $session.name }
          - { field: inviterEmail, control: email, hidden: true, defaultValue: $session.email }
          - field: locale
            control: select
            label: Language
            defaultValue: fr
            options: [{ value: en, label: English }, { value: fr, label: Français }]
```

## Constraints

- `$session.<field>` reads the caller's own `email`, `name`, `role` or `id`, or a preference (`language`, `notifyAutomationAlerts`, `notifyWeeklyDigest`), filled in the browser so a cached page names nobody. A preference that is true or false reads `'true'` or `'false'`, which a `switch` takes.
- A `select` with no default holds its first option.
- `hidden: true` sends a field without drawing it. `readOnly: true` draws it without letting anyone change it. Both work on table and endpoint forms, and both still send their value.
- Refused: a field that is `hidden` and `required` with no `defaultValue`. Give it one, or drop `required`.
- Neither `hidden` nor `readOnly` protects data: anyone can change what a browser sends. Guard the data with table permissions or your route's checks.
- Prefilling a declared form from a record or a mailed link: **Form Prefill**.
- The form itself (URL, method, toasts): **Endpoint Forms**.

## Prove it live

Sign in as Riverside Studio's owner and open `/invite`: "Invited by" already reads her name, Language reads Français, and the sent body carries her email.
