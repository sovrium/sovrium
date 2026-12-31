# Filling a Form Field from a Button

> A `fill` action writes a value into a form control as if typed, such as a saved reply into a message composer.

Use when the person asks: "click a saved reply to put it in the message", "insert a template into the text box", "prefill the note from the list".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: messages
    fields: [{ id: 1, name: body, type: long-text }]
  - name: scripts
    fields:
      [{ id: 1, name: title, type: single-line-text }, { id: 2, name: content, type: long-text }]
forms:
  - id: 1
    name: new-message
    title: New message
    submitTo: { table: messages }
    fields: [{ kind: table-field, column: body, label: Message }]
pages:
  - name: inbox
    path: /inbox
    components:
      - type: list
        props: { aria-label: Scripts }
        dataSource: { table: scripts }
        listDisplay: { itemTemplate: { title: $record.title } }
        onRowClick:
          { type: fill, target: composer, field: body, value: $record.content, mode: append }
      - { type: form, props: { id: composer }, formRef: new-message }
```

## Constraints

- `target` names a `form` (with `field`) or an `input` or `textarea`. `mode: replace` (default) overwrites; `append` adds.
- It runs from a button, a list row's button, a list item's `onRowClick` and a board's drop hook.
- Refused at validation: `fill` anywhere else (a sheet footer, a stepper's `onFinish`, an upload).
- Refused at startup: a `target` naming no component on its page, unless the page places a template.
- A target not on screen (a form in a closed dialog) is left alone.

## Prove it live

Click a script on `/inbox`: its text appears at the end of the Message field, and nothing is sent until the form is submitted.
