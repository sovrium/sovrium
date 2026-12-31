# Personal Reminders

> Each person sets a reminder on a record for herself: a reminders table, a form on the record's page, and a scheduled automation that notifies her when due.

Use when the person asks: "remind me about this task tomorrow at 9", "let people set their own reminders", "email me when a reminder is due".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: tasks
    fields: [{ id: 1, name: title, type: single-line-text, required: true }]
    permissions: { read: authenticated, create: authenticated }
  - name: reminders
    fields:
      - id: 1
        name: task
        type: relationship
        relatedTable: tasks
        relationType: many-to-one
        displayField: title
      - { id: 2, name: remind_at, type: datetime, required: true }
      - { id: 3, name: note, type: single-line-text, required: true }
      - { id: 4, name: sent_at, type: datetime }
      - { id: 5, name: person, type: created-by } # stamped on create
    permissions:
      { read: authenticated, create: authenticated, update: authenticated, delete: authenticated }
    rowLevelPermissions:
      read: { when: { field: person, operator: eq, value: $currentUser.id } }
      write: { when: { field: person, operator: eq, value: $currentUser.id } }
      delete: { when: { field: person, operator: eq, value: $currentUser.id } }
notifications:
  kinds: [{ name: reminder, label: Reminders, channels: { inApp: true, email: true } }]
forms:
  - id: 1
    name: new-reminder
    title: Remind me
    submitTo: { table: reminders }
    access: { require: authenticated }
    fields:
      - { kind: table-field, column: task }
      - { kind: table-field, column: remind_at, label: Remind me at }
      - { kind: table-field, column: note }
pages:
  - name: task
    path: /tasks/:id
    access: authenticated
    dataSource: { table: tasks, mode: single, param: id }
    components:
      - { type: text, element: h1, content: $record.title }
      - type: form
        formRef: new-reminder
        inlinePrefill: { prefill: { task: $parent.id }, lockPrefill: true }
```

## Config of the automation

Add this entry under `automations:` in the same file:

```yaml
- name: send-due-reminders
  trigger: { type: cron, expression: every 5 minutes }
  actions:
    - name: due
      type: record
      operator: list
      props:
        table: reminders
        limit: 500
        filter:
          logic: and
          conditions:
            - { field: remind_at, operator: lessThanOrEqual, value: '{{now}}' }
            - { field: sent_at, operator: isEmpty }
    - name: deliverEach
      type: loop
      operator: each
      props:
        items: '{{due.records}}'
        continueOnItemError: true
        actions:
          - name: notifyPerson
            type: notification
            operator: create
            props:
              kind: reminder
              recipients: '{{loop.item.person}}'
              source: { table: tasks, recordId: '{{loop.item.task}}' }
              title: 'Reminder: {{loop.item.note}}'
          - name: markSent
            type: record
            operator: update
            props: { table: reminders, id: '{{loop.item.id}}', data: { sent_at: '{{now}}' } }
```

## Constraints

- `person` is stamped with the signed-in person on create, and the row rules keep each reminder to her. Anyone else gets `404`.
- The form on the task's page locks the task, so she picks only the time and the note.
- Every five minutes the automation, running as the app, notifies each due reminder with an empty `sent_at`, then stamps it. `every minute` is more precise.
- A failed notification stays unstamped and is retried on the next run. Moving the time of a reminder already sent does not resend it: set a new one.

## Prove it live

Create a reminder due a minute from now on `/tasks/<id>`; within five minutes it is listed by `GET /api/notifications` and its `sent_at` is filled.
