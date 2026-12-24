# Contact form

> A public form where visitors leave their name, email and message, saved as records the team reads.

Use when the person asks: "add a contact form to my website that saves the messages", "let visitors send us a message", "collect enquiries".

## What it means

A form is an entry of `forms` with its own `path`. `submitTo.table` writes each answer as a record of `messages`. A visitor needs no account; only the team reads the records.

## Config

```yaml
tables:
  - name: messages
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true }
      - { id: 3, name: message, type: long-text, required: true }
    permissions: { read: authenticated, create: all, update: [admin], delete: [admin] }
forms:
  - id: 1
    name: contact
    title: Contact us
    path: /contact
    submitTo: { table: messages }
    fields:
      - { kind: table-field, column: name, label: Your name }
      - { kind: table-field, column: email, label: Your email }
      - { kind: table-field, column: message, label: How can we help? }
    onSuccess:
      type: successPage
      title: Thank you
      message: We will reply within one business day.
```

## Engine features

- **Forms Overview**: `path`, `submitTo` and `table-field` questions.
- **Form Success & Error Handling**: `onSuccess`.
- **Anti-Spam, Attribution & Analytics**: what protects a public form.
- **Table Permissions**: `create: all` lets visitors write, `read` keeps the messages to the team.

## Prove it live

`sovrium validate` passes. `/contact` shows three questions; a submission shows the thank-you page and a new record in `messages`.

## When they say it's wrong

- "Email me each message": add **Email me on a new order**, pointed at `messages`.
- "Ask for a phone number": a `phone-number` field on the table, then a `table-field` question for it.
