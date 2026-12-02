# Record & Comment Triggers

> The two triggers that fire from activity inside your app: a row changing, and someone talking about a row.

## Record trigger

A record trigger fires once per record on `create`, `update`, `delete`, and `restore` from the trash, whichever way the record was written.

```yaml
trigger:
  type: record
  table: orders
  events: [create, update]
  watchFields: [status] # only when status was touched
  condition: # ...and the row now reads paid
    conditions:
      - field: '{{trigger.data.record.status}}'
        operator: equals
        value: paid
```

`watchFields` asks what changed; `condition` asks what the row looks like now. Together they fire when an order goes to `paid`, and not when its address is corrected. `condition` alone fires on every edit of a matching row.

<!-- sovrium:options RecordTriggerSchema -->

:::details When a write starts nothing, or starts later

- `sovrium seed` fires nothing, and neither does an import into a table with `import: { fireEvents: false }`.
- A `restore` is not a `create`, and `watchFields` does not apply to it.
- The write answers before its runs start, so a run may not be listed yet. Read the run history for the outcome.
- Runs of different writes overlap up to `concurrency.limit` (5 by default). Each reads the record as its own write left it. Set the limit to `1` to run one at a time.

:::

### Firing on a transition

On an `update`, `condition` can read the row before the change at `{{trigger.data.previousRecord.<field>}}`. "Now `paid`, and not `paid` before" starts one run when the order is paid, and none for later edits.

```yaml
trigger:
  type: record
  table: orders
  events: [update]
  condition:
    conditions:
      - field: '{{trigger.data.record.status}}'
        operator: equals
        value: paid
      - field: '{{trigger.data.previousRecord.status}}'
        operator: notEquals
        value: paid
```

On a `create` or `delete`, `previousRecord` reads empty: `notEquals paid` holds.

### A record entering a view

`events: [enter]` with `view` starts a run each time a write brings a record into that view's filter: an update that makes it match, or a record created already matching. Staying in, leaving and deleting start nothing.

```yaml
trigger: { type: record, table: deals, events: [enter], view: closing-this-week }
```

:::details When a view trigger is refused or silent

- `enter` needs `view`, and `view` needs `enter`.
- A view the table does not declare, a SQL view, a filter on `$currentUser`, or on a lookup, rollup or count field is refused at load.
- A filter on a relative date (`$today`) is read at the moment of the write, as the view would list the record then. It does not fire as time passes.
- The filter is judged as the system: row rules and field permissions do not hide a record from it.

:::

### Writes by other automations

A record an automation writes starts its table's record automations, as an API write would, from any step, loop or code.

:::details When a loop is refused or stopped

- At validation: a step that writes a field its own trigger watches (or its own table, with no `watchFields`), a `create` into the table that starts it, and two automations whose writes start each other with no `condition`. A `condition` the written value can never meet makes the write safe.
- At run time: a chain stops after four automation writes. The step that would go deeper fails without writing, and its run says why. A request to the app's own address past that limit answers `409`.

:::

### What the trigger hands you

The row is at `{{trigger.data.record.*}}`, or `{{trigger.record.*}}`: the stored row, with its `id`, timestamps and defaults. `{{trigger.data.status}}` does not resolve.

| Path                                | Available on  | Contains                      |
| ----------------------------------- | ------------- | ----------------------------- |
| `{{trigger.data.record.*}}`         | every event   | The row after the change      |
| `{{trigger.data.previousRecord.*}}` | `update` only | The row before the change     |
| `{{trigger.data.records}}`          | batch writes  | The full set of affected rows |

`{{trigger.user.id}}`, `role`, `email`, `name` and `language` name who made the write. Written by another automation, `id` and `role` read `system`. A form submission or an anonymous visitor has no `trigger.user`.

A `user` field holds the person (`{{trigger.data.record.assignee.email}}`), and a many-to-one `relationship` the related row (`{{trigger.data.previousRecord.customer.name}}`). Read alone, either is its id. A many-to-many field reads as its list of ids.

:::details Fields the trigger leaves out

- A field whose `read` list names no role below the admin tier is never in either row or in a related row, and the run history never stores it. Read it with a `record/read` step.
- `trigger.user` still names the author when the table hides its author columns from non-admins. Leave it out of anything sent to them.
- The trigger's own `condition` reads every field of a related row.

:::

## Comment trigger

A comment trigger fires when a comment is posted on a record of a table with comments enabled.

```yaml
trigger:
  type: comment
  table: tickets
  when: created # or approved, after moderation
  filter: { mentionsOnly: true }
```

Use `when: approved` for anything people see, so a moderated comment does not page a channel before it is cleared. `created`, the default, suits internal notifications.

<!-- sovrium:options CommentTriggerSchema -->

<!-- sovrium:options CommentTriggerFilterSchema -->

:::details When a comment trigger is refused or skips

- `topLevelOnly` and `repliesOnly` together are refused.
- A comment awaiting moderation starts nothing.
- `respectReadPermissions` (`true` by default) skips a comment whose author may not read the record. Set it to `false` only when the automation must run for every comment.
- An automation answering comments with comments stops after four writes, like a record chain.

:::

### What the trigger hands you

| Path                                      | Type         | Contains                                                                                                                                                                                                         |
| ----------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$trigger.comment.id`                     | UUID         | The comment row                                                                                                                                                                                                  |
| `$trigger.comment.body`                   | string       | The comment body, as rich text                                                                                                                                                                                   |
| `$trigger.comment.author.{id,email,name}` | string       | Who wrote it                                                                                                                                                                                                     |
| `$trigger.comment.parentCommentId`        | UUID or null | `null` on a top-level comment; the parent's id on a reply                                                                                                                                                        |
| `$trigger.record.*`                       | object       | The record the comment was posted on                                                                                                                                                                             |
| `$trigger.threadParticipants`             | string array | Email addresses of the earlier authors of the thread whose records list still admits the record, excluding the new author; on a first comment, the record owner, while her records list still admits the record. |
| `$trigger.mentions`                       | UUID array   | The users the comment mentions who can read the record                                                                                                                                                           |
| `$trigger.mentionedEmails`                | string array | Those same users' addresses, excluding the comment's own author                                                                                                                                                  |

`mentions` holds ids, `mentionedEmails` addresses. Send to the second:

```yaml
- name: notifyMentioned
  type: email
  operator: send
  props:
    to: '{{trigger.mentionedEmails}}' # never '{{trigger.mentions}}': ids are not addresses
    subject: 'You were mentioned on {{trigger.record.title}}'
    body: '{{trigger.comment.author.name}} wrote: {{trigger.comment.body}}'
```

:::details Who counts as mentioned

- A mention is `@[<user id>]` markup (what the composer writes when someone picks a person) or an id in the request's `mentions` array. A name typed by hand mentions nobody.
- Only people who can read the record count. A mention of anyone else, or of an unknown id, never reaches either list.
- `mentionedEmails` drops the comment's author and repeats. A comment `comment/create` writes with `runAs: system` has no author.

:::
