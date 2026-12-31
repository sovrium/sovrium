# Event registration with confirmation

> People register for an event through a form and receive a confirmation email.

Use when the person asks: "people register for my workshop and get a confirmation email", "confirm each booking by email".

## What it means

A registration is a record of `registrations`, written by the form. A record trigger on `create` sends the confirmation to the address the person typed.

## Config

```yaml
tables:
  - name: registrations
    fields:
      - { id: 1, name: full_name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: session, type: single-select, options: [Morning, Afternoon], required: true }
    permissions: { read: authenticated, create: all, update: [admin], delete: [admin] }
forms:
  - id: 1
    name: register
    title: Register for the pottery workshop
    path: /register
    submitTo: { table: registrations }
    fields:
      - { kind: table-field, column: full_name }
      - { kind: table-field, column: email }
      - { kind: table-field, column: session }
automations:
  - name: confirm-registration
    trigger: { type: record, table: registrations, events: [create] }
    actions:
      - name: confirm
        type: email
        operator: send
        props:
          to: '{{trigger.data.record.email}}'
          subject: 'You are registered: {{trigger.data.record.session}} session'
          body: 'Thank you {{trigger.data.record.full_name}}, see you there.'
```

## Engine features

- **Forms Overview**: the form and its `table-field` questions.
- **Record & Comment Triggers**: `events: [create]` fires on a form submission too.
- **Email & Notification Actions**: mail leaves once the operator sets `SMTP_HOST`.

## Prove it live

`sovrium validate` passes. A submission on `/register` adds a record and a completed run with one email.

## When they say it's wrong

- "Stop at 20 places": see **Form Availability**.
- "One registration per email": `unique: true` on `email`.
