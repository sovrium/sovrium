# Notifications

> Declare the kinds of notification your app sends; each person lists hers, marks them read and chooses, per kind, whether they reach her in the app, by email or in a digest.

Declare the kinds of notification your app sends. Each person gets her own list, marks them read, and picks per kind how they reach her. You declare no table or access rule.

```yaml
notifications:
  kinds:
    - name: mention
      label: Mentions
      channels: { inApp: true, email: true }
    - name: reply
      label: Replies
      channels: { inApp: true, digest: true }
  retention:
    days: 90
```

<!-- sovrium:options NotificationsSchema -->

## Kinds and channels

A `notification` step names one of these kinds. Its `channels` are the defaults until the recipient changes them:

- `inApp`: listed in her notifications (on unless turned off);
- `email`: sent to her account address through the app's email transport;
- `digest`: kept for a periodic summary.

:::details What happens to a digest-only notification

This version does not send the digest yet. A notification kept only for the digest is neither listed nor emailed, and is deleted `retention.days` after it was created.

A `notification` step naming a kind the config does not declare is refused when the config loads.

:::

## Reading and marking

Every route needs a session and answers for the caller alone. Another person's notification answers `404`.

| Route                                | Does                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------ |
| `GET /api/notifications`             | Her notifications, newest first, with `unreadCount`                      |
| `POST /api/notifications/:id/read`   | Marks the one she opened                                                 |
| `POST /api/notifications/read-all`   | Marks all of hers read                                                   |
| `GET /api/notifications/preferences` | Her channels for each declared kind, the kind's defaults where unchanged |
| `PUT /api/notifications/preferences` | Changes the channels it names, per kind                                  |

Listing marks nothing read. A notification stores which record it is about, not a copy of it, so opening the record applies her current permissions.

## A reminder a person sets for herself

A reminder is a row in a table you declare, delivered by one `cron` automation:

```yaml
name: atelier
auth:
  strategies:
    - type: emailAndPassword
tables:
  - id: 1
    name: tasks
    fields:
      - { id: 1, name: title, type: single-line-text, required: true }
    permissions: { read: authenticated, create: authenticated }
  - id: 2
    name: reminders
    fields:
      - {
          id: 1,
          name: task,
          type: relationship,
          relatedTable: tasks,
          relationType: many-to-one,
          displayField: title,
        }
      - { id: 2, name: remind_at, type: datetime, required: true }
      - { id: 3, name: note, type: single-line-text, required: true }
      - { id: 4, name: sent_at, type: datetime }
      - { id: 5, name: person, type: created-by } # stamped on create, never sent
    permissions:
      read: authenticated
      create: authenticated
      update: authenticated
      delete: authenticated
    rowLevelPermissions:
      read: { when: { field: person, operator: eq, value: $currentUser.id } }
      write: { when: { field: person, operator: eq, value: $currentUser.id } }
      delete: { when: { field: person, operator: eq, value: $currentUser.id } }
notifications:
  kinds:
    - name: reminder
      label: Reminders
      channels: { inApp: true, email: true }
forms:
  - id: 1
    name: new-reminder
    title: Remind me
    submitTo: { table: reminders }
    access: { require: authenticated }
    fields:
      - { kind: table-field, column: task }
      - { kind: table-field, column: remind_at, label: Remind me at }
      - { kind: table-field, column: note, label: Note }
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
automations:
  - name: send-due-reminders
    trigger: { type: cron, expression: every 5 minutes }
    actions:
      - name: due
        type: record
        operator: list
        props:
          table: reminders
          filter:
            logic: and
            conditions:
              - { field: remind_at, operator: lessThanOrEqual, value: '{{now}}' }
              - { field: sent_at, operator: isEmpty }
          sort: [{ field: remind_at }]
          limit: 500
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

- `person` is stamped with the signed-in person on create, and the row rules keep each reminder to her. Anyone else gets `404`.
- The form on the task's page locks the task, so she picks only the time and the note.
- Every five minutes the automation, running as the app, notifies each due reminder whose `sent_at` is empty, then stamps it. Pick another period (`every minute`) for other precision.
- A failed notification stays unstamped and is retried on the next run. Moving the time of a reminder already sent does not resend it: set a new one.

## Retention and personal data

Once a day, notifications read more than `retention.days` ago (90 by default) are deleted. An unread in-app notification is never deleted by this rule.

Notifications and preferences appear in the person's account export and are deleted when her account is erased, together with the reminders her `created-by` field names.
