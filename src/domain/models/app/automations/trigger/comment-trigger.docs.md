# Comment Trigger

> Start an automation when someone comments on a record, with filters for mentions, replies and moderation, and the addresses of the people mentioned.

Use when the person asks: "email me when someone mentions me", "tell the ticket owner about new comments", "post approved comments to the team", "notify everyone in the thread".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tickets
    fields: [{ id: 1, name: title, type: single-line-text }]
    comments: { moderation: manual } # each comment approved by hand
automations:
  - name: notify-mentioned
    trigger:
      type: comment
      table: tickets
      when: created # or approved, after moderation
      filter: { mentionsOnly: true }
    actions:
      - name: email
        type: email
        operator: send
        props:
          to: '{{trigger.mentionedEmails}}' # never trigger.mentions: ids are not addresses
          subject: 'You were mentioned on {{trigger.record.title}}'
          body: '{{trigger.comment.author.name}} wrote: {{trigger.comment.body}}'
```

<!-- sovrium:options CommentTriggerSchema -->

<!-- sovrium:options CommentTriggerFilterSchema -->

## Constraints

- The table must have comments enabled.
- `when: approved` for anything people see, so a moderated comment pages nobody before it is cleared; `created` (the default) suits internal notices. A comment awaiting moderation starts nothing.
- Refused: `topLevelOnly` and `repliesOnly` together.
- `respectReadPermissions` (default `true`) skips a comment whose author may not read the record. Set `false` only when every comment must run.
- An automation answering comments with comments stops after four writes.

## Constraints on what the run reads

- `$trigger.comment.id`, `.body` (rich text), `.author.{id,email,name}`, `.parentCommentId` (`null` on a top-level comment).
- `$trigger.record.*`: the record commented on.
- `$trigger.threadParticipants`: addresses of the thread's earlier authors whose records list still admits the record, without the new author; on a first comment, the record owner while her list admits it. When a participant's account is erased, the address it had leaves the list of past runs, and a waiting run goes on without it.
- `$trigger.mentions`: ids of mentioned users who can read the record. `$trigger.mentionedEmails`: their addresses, without the comment's author and without repeats.
- A mention is `@[<user id>]` markup (what the composer writes when someone picks a person) or an id in the request's `mentions` array. A name typed by hand mentions nobody; a mention of someone who cannot read the record, or of an unknown id, reaches neither list.
- A comment `comment/create` writes with `runAs: system` has no author.

## Prove it live

Post a comment mentioning a colleague on a ticket: the run history shows one run and the colleague receives the email; a comment without a mention starts nothing.
