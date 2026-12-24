# Comment Actions

> Post, read, edit, moderate and delete the comments of a record's thread from inside a workflow, as the app or as the person who triggered it.

Use when the person asks: "post a thank-you note on each new request", "copy notes from the other tool onto the record", "correct the build note", "hide that comment until someone approves it".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: requests
    fields: [{ id: 1, name: requester_name, type: single-line-text }]
    comments: { threading: true }
automations:
  - name: acknowledge-request
    trigger: { type: record, table: requests, events: [create] }
    actions:
      - name: acknowledge
        type: comment
        operator: create # or list, update, moderate, delete
        props:
          table: requests
          recordId: '{{trigger.record.id}}'
          content: 'Thanks {{trigger.record.requester_name}}, we will answer within two working days.'
          runAs: system # the default; triggering-user posts as the person
```

<!-- sovrium:options CommentActionSchema -->

## Constraints on operators

- `create`: `table`, `recordId`, `content`, optional `parentCommentId`, `mentions`, `runAs`. Posts a comment or a reply; returns `{ id, status, parentCommentId }`.
- `list`: `table`, `recordId`, optional `limit`, `runAs`. Reads the thread, oldest first, as `{ comments, count }`. A list never carries authors' email addresses.
- `update`: `table`, `recordId`, `commentId`, `content`, `runAs`. Replaces the text and keeps the comment's id, author, date and place; returns `{ id, content }`.
- `moderate`: `table`, `recordId`, `commentId`, `status` (`approved`, `pending` or `rejected`), `runAs`. Changes only whether it is shown; returns `{ id, status }`.
- `delete`: `table`, `recordId`, `commentId`, `runAs`. Soft-deletes one comment of the thread; returns `{ id }`.

## Constraints on whose comment it is

- `runAs: system` (the default) posts as the app, outside the table's comment permissions. The comment is signed with the app's name wherever it is drawn: the thread, a conversation's reply summary, and the sheet that summary opens.
- `runAs: triggering-user` posts as the person, under their permissions; a trigger with no person falls back to `system`.
- A run someone started by hand always acts as that person.
- As a person, a step they could not take themselves (a record they cannot read, someone else's comment, a table they do not moderate, a comment of another thread) fails with `Resource not found`.

## Constraints on content

- Content must render to 1 to 10,000 characters.
- A reply must answer a top-level comment of the same record.
- Mentions count only for people who can read the record.
- A comment automation writing comments on its own table stops after four writes.
- The rate limit and spam checks of the public comments API do not apply.

## Prove it live

Add a request: its comment thread shows the thank-you note, signed with the app's name, and the run history lists the run with the step's `{ id, status }`.
