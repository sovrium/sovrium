# Action Types: Comment Actions

> **Feature Area**: Automations - Record Comments from a Workflow
> **Schema**: `src/domain/models/app/automations/actions/comment/index.ts`

---

## US-AUTOMATIONS-ACTIONS-COMMENT: Comment Actions

**As a** developer,
**I want to** post, read, edit, moderate and delete comments on a record's thread from an automation,
**so that** a workflow can bring a conversation in from another tool, leave a note for the people who follow a record, and keep the thread in step with the outside world — without calling the app's own HTTP API with a stored key.

### Overview

An automation reacts to a comment with the `comment` trigger. These actions let it write one, read a thread, and change or remove a comment:

- **`comment/create`** posts through the comments API's own rules: the content must render to 1 to 10,000 characters, a reply must answer a top-level comment of the same thread, the people it mentions count only when they can read the record, the table's moderation policy decides whether it is published or queued, and a published comment starts the table's `comment` automations. The two guards that exist against a stranger on the internet — the per-address rate limit and the spam heuristics (honeypot, blocked words, link threshold) — do not apply: an automation is not that stranger.
- **`comment/list`** reads the thread oldest first. It never carries an author's email address.
- **`comment/delete`** soft-deletes one comment, addressed by its thread and its id.
- **`comment/update`** replaces the text of one comment, addressed by its thread and its id. The comment keeps its id, its author, its date and its place in the thread; the new text is judged as `create` judges it (1 to 10,000 characters once rendered). It is the AUTHOR's edit.
- **`comment/moderate`** sets the moderation status of one comment (`approved`, `pending` or `rejected`) and never touches its text. It is the MODERATOR's change.

Editing a comment is two operators because it is two permissions: an author may change what they wrote, a moderator may publish or hide what anyone wrote. One operator carrying both would let a step that only means to correct a typo also publish a queued comment.

`runAs` decides whose action it is, as on `record/*`:

| `runAs`                | `create`                                                                                                                  | `list`                                                                                      | `delete`                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `system` (default)     | The comment has no author account and is shown as written by the app; the table's comment permissions do not apply        | Every comment not deleted, pending and rejected ones included, each with its `status`       | Any comment of the thread                          |
| `triggering-user`      | The comment is the triggering user's, and meets their comment and record read permissions exactly as their own post would | What they would read through the comments API: published comments only unless they moderate | Their own comment, or any comment if they moderate |
| (trigger with no user) | Falls back to `system`                                                                                                    | Falls back to `system`                                                                      | Falls back to `system`                             |

| `runAs`                | `update`                                          | `moderate`                                   |
| ---------------------- | ------------------------------------------------- | -------------------------------------------- |
| `system` (default)     | Any comment of the thread                         | Any comment of the thread                    |
| `triggering-user`      | Their own comment only, on a record they may read | Only when they moderate the table's comments |
| (trigger with no user) | Falls back to `system`                            | Falls back to `system`                       |

A run someone started by hand always acts as that person, whatever `runAs` says. A step its caller may not take — a record they may not read, a table they may not comment on, a comment that is not theirs to edit, a table they do not moderate, a comment from another record's thread, a comment that does not exist — fails with `Resource not found`, and nothing is written, changed or removed.

A comment one automation writes can start another automation, which can write a comment in turn. That chain stops where a chain of record writes stops: at the fourth automation write, the step that would go one level deeper fails, naming the limit, and its run says why in run history. Record writes and comments count on the same depth, so a chain that alternates between them is bounded too.

### Configuration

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

  - name: summarise-thread
    trigger:
      type: record
      table: requests
      events: [update]
      watchFields: [status]
    actions:
      - name: thread
        type: comment
        operator: list
        props:
          table: requests
          recordId: '{{trigger.record.id}}'
          limit: 50
      - name: retractAcknowledgement
        type: comment
        operator: delete
        props:
          table: requests
          recordId: '{{trigger.record.id}}'
          commentId: '{{thread.comments.0.id}}'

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

  - name: approve-imported-review
    trigger:
      type: webhook
      method: POST
    actions:
      - name: approve
        type: comment
        operator: moderate
        props:
          table: reviews
          recordId: '{{trigger.data.body.review_id}}'
          commentId: '{{trigger.data.body.comment_id}}'
          status: approved
```

### Step Output

| Operator   | Output                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create`   | `{ id, status, parentCommentId }` — `status` is `approved` or `pending`                                                                                       |
| `list`     | `{ comments, count }` — each comment `{ id, content, status, parentCommentId, createdAt, author }`, `author` being `{ id, name }` or `null` for the app's own |
| `delete`   | `{ id }`                                                                                                                                                      |
| `update`   | `{ id, content }`                                                                                                                                             |
| `moderate` | `{ id, status }`                                                                                                                                              |

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                        | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMMENT-001 | `comment/create` as the system posts a published comment with no author account on the record's thread, and a later step reads its id                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-002 | `comment/create` as the triggering user posts the comment in their name when they may comment, and on a table they may not comment on fails with `Resource not found`, writing nothing                                           | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-003 | `comment/create` judges the rendered content as a posted comment is judged: empty or over 10,000 characters fails the step, and nothing is written                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-004 | A reply must answer a top-level comment of the same record: a reply to a reply is refused, and a parent from another record's thread fails as a missing one                                                                      | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-005 | Neither the rate limit nor the spam heuristics apply to an automation's comment: blocked words and a burst past the limit are published, while the table's manual moderation still queues it as pending                          | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-006 | A published comment from an automation starts the table's comment automations, and the people it mentions reach them only when they can read the record                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-007 | A comment automation that writes a comment re-triggering itself stops at the depth limit: four automation comments are written, and the run refused at the limit fails naming the limit                                          | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-008 | `comment/list` as the system reads every comment not deleted, pending ones included, with its status and no author email; as the triggering user it reads the published comments only, and nothing on a record they may not read | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-009 | `comment/delete` as the triggering user deletes their own comment and refuses another person's; as the system it deletes any comment of the thread; a comment id from another thread fails as a missing one                      | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-010 | `comment/update` replaces the text of a comment, which keeps its id, author, date and place in the thread; as the triggering user it edits their own comment and refuses another person's                                        | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-011 | `comment/moderate` changes a comment's moderation status and never its text; as the triggering user it is refused unless they moderate the table                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-012 | `comment/update` judges the rendered text as a posted comment is judged, and `update` or `moderate` on a comment of another record's thread fails as a missing one; nothing changes                                              | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-013 | A comment a `comment/create` step posts as the app is drawn under the app's name (its `displayName`, else its name) with its initial, never as « Anonymous », and the comments API marks it as posted by the app                 | ✅     |
| APP-AUTOMATION-ACTION-COMMENT-014 | A comment the app wrote is signed by the app in a conversation too: a turn's reply summary names the app among its last repliers, and the sheet it opens draws it under the app's name and initial, never « Anonymous »          | ✅     |

### Regression Tests

| Spec ID                                  | Workflow                                                                                  | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMMENT-REGRESSION | An automation posts, reads and deletes comments on a thread, as the app and as the person | ✅     |

### A comment the app writes is signed by the app (`-013`)

A step that runs as the app stores no account and no guest name. The thread draws the app's name, the same one `$app.label` reads, and its initial; the comments API returns `postedByApp: true` with `userId` and `guestName` still `null`. A guest who leaves no name reads « Anonymous ».

**The same comment in a conversation (`-014`).** A comment is also drawn under a conversation turn (`message.replies`): its reply summary shows the last repliers, and pressing it opens the thread in a sheet. Both sign the app's comment as the thread does: the summary counts the app among the last repliers, under its name and initials, and the sheet draws the comment under the app's name and initial.

### Out of Scope

- **Posting as a named account** — not offered. A step that writes under a person's name the person never typed breaks the one thing a thread promises, that a name is its author. The legitimate case, a comment written in the name of the person whose action started the run, is `runAs: triggering-user` (`-002`); demo threads in a person's name are written by a seed file, which the operator runs on purpose.

- **One operator that edits text and status together** — refused by design: they are two permissions (see above).
- **Editing a comment's mentions or its parent** — `update` replaces the text only; the mentions it carries are read from the new text's `@[<user id>]` markup.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/comment/index.ts`
- **Schema**: `src/domain/models/app/automations/actions/comment/create.ts`
- **Schema**: `src/domain/models/app/automations/actions/comment/list.ts`
- **Schema**: `src/domain/models/app/automations/actions/comment/delete.ts`
- **Schema**: `src/domain/models/app/automations/actions/comment/update.ts`
- **Schema**: `src/domain/models/app/automations/actions/comment/moderate.ts`
- **Handlers**: `src/application/use-cases/automations/action-handlers/comment.ts` (create), `src/application/use-cases/automations/action-handlers/comment-thread.ts` (list, delete), `src/application/use-cases/automations/action-handlers/comment-actor.ts` (`runAs` and the caller's reach)
- **Post sequence** (shared with the comments API): `src/application/use-cases/tables/comment-post-programs.ts`
- **Loop guard**: `src/application/use-cases/automations/run/comment-event-channel.ts`
- **E2E Spec**: `specs/automations/actions/comment.spec.ts`
