# Comment Actions

> Posting, reading, editing, moderating and deleting the comments of a record's thread from inside a workflow, as the app or as the person who triggered it.

`comment` steps post and manage the comments of a record's thread, for instance to bring a note written in another tool onto the matching record.

```yaml
automations:
  - name: acknowledge-request
    trigger:
      type: record
      table: requests
      events: [create]
    actions:
      - name: acknowledge
        type: comment
        operator: create
        props:
          table: requests
          recordId: '{{trigger.record.id}}'
          content: 'Thanks {{trigger.record.requester_name}}, we will answer within two working days.'
```

| Operator   | Props                                                                     | Does                                                                                                    |
| ---------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `create`   | `table`, `recordId`, `content`, `parentCommentId?`, `mentions?`, `runAs?` | Posts a comment or a reply and returns `{ id, status, parentCommentId }`                                |
| `list`     | `table`, `recordId`, `limit?`, `runAs?`                                   | Reads the thread, oldest first, as `{ comments, count }`                                                |
| `delete`   | `table`, `recordId`, `commentId`, `runAs?`                                | Soft-deletes one comment of the thread and returns `{ id }`                                             |
| `update`   | `table`, `recordId`, `commentId`, `content`, `runAs?`                     | Replaces the text of one comment, keeping its id, author, date and place, and returns `{ id, content }` |
| `moderate` | `table`, `recordId`, `commentId`, `status`, `runAs?`                      | Sets one comment's moderation status (`approved`, `pending` or `rejected`) and returns `{ id, status }` |

<!-- sovrium:options CommentActionSchema -->

`update` changes a comment's text and keeps its id, author, date and place. `moderate` changes only whether it is shown.

## Whose comment it is

`runAs: system` (the default) posts as the app, outside the table's comment permissions. `runAs: triggering-user` posts as the person, under their permissions; a trigger with no person falls back to `system`. A run someone started by hand always acts as that person.

```yaml
automations:
  - name: correct-build-note
    trigger:
      type: webhook
      method: POST
    actions:
      - name: correct
        type: comment
        operator: update
        props:
          table: requests
          recordId: '{{trigger.data.body.request_id}}'
          commentId: '{{trigger.data.body.comment_id}}'
          content: 'Build passed on the second attempt.'
```

:::details When a comment step is refused

- As a person, a step they could not take themselves (a record they cannot read, someone else's comment, a table they do not moderate, a comment of another thread) fails with `Resource not found`.
- Content must render to 1 to 10,000 characters. A reply must answer a top-level comment of the same record.
- Mentions count only for people who can read the record.
- A comment automation writing comments on its own table stops after four writes.
- The rate limit and spam checks of the public comments API do not apply. A list never carries authors' email addresses.

:::
