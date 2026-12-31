# Comment-Posted Trigger

> **Feature Area**: Automations — Comment-posted trigger payload
> **Schema**: `src/domain/models/app/automations/trigger/comment.ts` (`CommentTriggerSchema`, `CommentTriggerFilterSchema`)
> **E2E Specs**: `specs/automations/triggers/comment-posted.spec.ts`

---

## Overview

The **comment-posted trigger** fires automations when a comment is created on a record. A comment is
an event like any other, so no polling and no webhook is needed.

The trigger payload distinguishes top-level comments from replies via
`parentCommentId`, exposes thread participants (excluding the new author)
for "notify the conversation" patterns, and surfaces `@mentions` for
direct-notification workflows. Optional filters narrow firing to
top-level-only, replies-only, or mentions-only — supporting the most
common notification patterns declaratively.

By default, the trigger respects `tablePermissions.read.when` — i.e., it only fires when the **comment author** has read access to the record.

---

## US-AUTOMATIONS-TRIGGERS-COMMENT-POSTED: Comment-Posted Trigger

**As a** developer,
**I want to** automate workflows when comments are created on records,
**so that** I can implement notifications, audit logs, and "@mention"
delivery declaratively without webhooks or polling.

### Configuration

```yaml
automations:
  # Notify thread participants of any new comment
  - name: notify-thread
    trigger:
      type: comment
      table: tickets
      when: created
    actions:
      - name: emailParticipants
        type: email
        props:
          to: '{{trigger.threadParticipants}}'
          subject: 'New reply on {{trigger.record.title}}'
          template: comment-notify

  # Notify the people mentioned on a top-level comment
  - name: notify-mentions
    trigger:
      type: comment
      table: tickets
      filter:
        mentionsOnly: true
        topLevelOnly: true
    actions:
      - name: emailMentions
        type: email
        props:
          to: '{{trigger.mentionedEmails}}'
          subject: 'You were mentioned on {{trigger.record.title}}'
```

> **Why not `to: '{{trigger.mentions}}'`?** It would not deliver. `$trigger.mentions` is an array of
> **user IDs**, so the `email.send` `to` resolves to a comma-joined id list and the action fails
> with ``email.send requires a `to` address``. `$trigger.mentionedEmails` carries the same people
> as addresses.

### Trigger Payload

| Path                                      | Type         | Description                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$trigger.record.*`                       | object       | The record the comment was posted on                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `$trigger.comment.id`                     | UUID         | Comment row id                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `$trigger.comment.body`                   | string       | Comment body (rich text)                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `$trigger.comment.author.{id,email,name}` | string       | Comment author                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `$trigger.comment.parentCommentId`        | UUID \| null | Null for top-level comments; UUID for replies                                                                                                                                                                                                                                                                                                                                                                                                           |
| `$trigger.threadParticipants`             | string[]     | Email-addressable participants on the thread, **excluding** the new author — usable directly as an `email.send` `to`. Only the authors whose records list still admits the record are named: an author whose grant was withdrawn or whose role no longer reads the record is left out. For a **first** comment the set falls back to the record owner so notifications still have a recipient, and only while her records list still admits the record. |
| `$trigger.mentions`                       | UUID[]       | Ids of the users the comment mentions: the `@[<user id>]` markup in the body merged with any `mentions[]` sent by an API caller, keeping only users who can read the record. **Not email-addressable** — use `mentionedEmails`. A typed `@name` that was not picked in the composer is not a mention.                                                                                                                                                   |
| `$trigger.mentionedEmails`                | string[]     | Email addresses of the mentioned users, **excluding** the comment's author, usable directly as an `email.send` `to`.                                                                                                                                                                                                                                                                                                                                    |

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                | Status |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-TRIGGER-COMMENT-001          | Top-level comment fires the trigger with `parentCommentId: null`                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-002          | Reply fires with `parentCommentId` populated and `threadParticipants` excluding the new author                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-003          | `threadParticipants` is a unique union of authors across the thread                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-004          | `respectReadPermissions: true` (default) suppresses the trigger when the author has no read access (Z-3)                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-005          | `filter.mentionsOnly: true` + comment with `@<name>` mentions populates `$trigger.mentions` correctly                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-006          | `$trigger.threadParticipants` resolves to **email addresses** so it is usable directly as an `email.send` `to`: a prior commenter receives the notification at their address                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-007          | A **first** comment yields a non-empty, email-addressable recipient set (the record owner) so a "notify thread participants" automation still delivers when there are no prior commenters                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-008          | The first-comment owner fallback resolves the owner from a **custom-named** `created-by` field (e.g. `author`), not only the literal `created_by` column, so the owner is notified                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-009          | `$trigger.mentionedEmails` resolves mentioned users to **email addresses** so a mention-scoped notification can be delivered                                                                                                                                             | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-010          | A mention picked in the page composer fires a mentionsOnly trigger addressed to the mentioned user, not the author                                                                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-011          | A typed @name that was not picked is no mention, so a mentionsOnly trigger stays silent                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-012          | The body markup is the mention, and a person who cannot read the record is never mentioned                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-013          | `threadParticipants` names only the earlier authors whose records list still admits the record, so one whose grant was withdrawn or whose role was changed is left out, and the first-comment owner fallback names the owner only while her list still admits the record | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-REGRESSION   | User can complete full comment-posted workflow                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-COMMENT-REGRESSION-2 | Mentions written in the page composer reach mentionsOnly automations, and only for readers of the record                                                                                                                                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/trigger/comment.ts` —
  `CommentTriggerSchema`, `CommentTriggerFilterSchema`
- **Read permission**: `respectReadPermissions: true` consults the table's
  `rowLevelPermissions.read.when` predicate at trigger evaluation

### `threadParticipants` is email-addressable

`{{trigger.threadParticipants}}` resolves to the
EMAIL ADDRESSES of the thread participants (prior comment authors, minus
the new author), usable directly as an `email.send` `to`. For a **first**
comment — where there are no prior commenters — the set falls back to the
record OWNER (`created_by`) so a notify-thread automation still has a recipient. The envelope is built by `resolveThreadParticipants` and `buildCommentTriggerData` (`src/application/use-cases/automations/trigger-comment-event.ts`).

### `mentionedEmails` addresses the mentioned people

`$trigger.mentionedEmails` resolves the comment's
`mentions[]` user ids to their EMAIL ADDRESSES, usable directly as an
`email.send` `to`. The comment's own author is excluded even if self-mentioned.

It sits beside `$trigger.mentions`, which keeps the user ids: an automation may need either.

### Mentions written in the page composer (APP-AUTOMATION-TRIGGER-COMMENT-010 to -012)

An API caller posts `mentions` with the user ids it holds (`-005`, `-009`). A person writing in a
page picks them: the composer's `@` picker (US-PAGES-SOCIAL-COMMENTS-MENTIONS in
`as-developer/pages/social/comments.md`) writes the mention into the body as `@[<user id>]`. The
server derives the comment's mentions from that markup, merges any `mentions[]` an API caller sent,
and keeps only users who can read the record — the same audience the picker offers. The result feeds
both `$trigger.mentions` and `$trigger.mentionedEmails`, and the author stays out of
`mentionedEmails`.

- `-010`: a mention picked in the composer fires the automation, with the
  mentioned user's id and address and without the author's.
- `-011`: a name typed after `@` without picking it is plain text, so the
  automation stays silent; picking the same person in a second comment fires it.
- `-012`: a mention of someone who cannot read the record is dropped whether it
  arrived as markup or in `mentions[]`; markup alone, with no `mentions[]`, is
  enough to mention a reader.

**Why the body is the carrier.** One representation per comment: the stored body already names the
person, the thread renders it, and an edit round-trips it. `mentions[]` stays accepted for API
callers.

**Why the audience filter is server-side.** The picker filters its list for the writer's comfort; the server applies the record's `read` permission to every mention, whichever way it arrives.

### Thread participants follow the records list (APP-AUTOMATION-TRIGGER-COMMENT-013)

`threadParticipants` is a list of people a "notify the thread" automation writes to about a record, so it names only people who may still open that record.

**Contract:** each earlier author is named only when her records list admits the record at the moment the comment is posted — the same answer the records API gives her for that record, judged with her current role, groups and grants. The first-comment owner fallback applies the same judgement to the owner: an owner whose list no longer admits the record is not named, and the set is then empty. The new author stays excluded either way.

### The owner fallback reads the table's `created-by` field by its name

The owner fallback resolves the record owner from the table's declared `created-by` field BY ITS
NAME — looking up the `created-by`-typed field name from the table schema — so a custom-named owner
field (e.g. `author`) is honoured exactly like the literal `created_by` (`createdByFieldNames`,
`src/domain/models/app/tables/authorship-fields.ts`).
