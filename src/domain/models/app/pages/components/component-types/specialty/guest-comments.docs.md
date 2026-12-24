# Guest Comments

> Let visitors who are not signed in comment on a public record, with a name and an email, moderation, replies and spam rules.

Use when the person asks: "let readers comment on the blog without an account", "approve comments before they appear", "allow replies to comments", "block comments with spam words".

## Operation

No operation ships for this yet: edit the config below.

## Config

The table's `comments` settings choose guests, moderation, replies and spam rules.

```yaml
tables:
  - name: articles
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions: { read: all, comment: all } # guests read and post only where both are all
    comments:
      guestComments: true
      guestEmailRequired: true # the default
      threading: true # a single-level Reply on top-level comments; flat by default
      moderation: manual # or auto, or auth-required
      spamProtection: { maxLinksBeforeModeration: 2, blockedWords: [casino] }
pages:
  - name: article
    path: /articles/:id
    dataSource: { table: articles }
    components:
      - { type: comments, table: articles }
```

## Constraints on guests

- The form also asks for a name and an email, beside the same **Formatting** toolbar. The name is required, 1 to 100 characters; the email is required when `guestEmailRequired` is on.
- A guest cannot attach files: no **Attach files** control is shown, and her post carrying a file is refused with `400`, storing nothing.
- A guest can read the thread only where the table's `read` is `all`, and post only where `comment` is `all` too. Elsewhere a signed-out visitor gets `401`.
- Under `auth-required`, a signed-out visitor gets `401` whatever she sends.

## Constraints on moderation and spam

- `manual` holds new comments for an admin (the built-in `admin` or the app's top role) to approve; `auto` publishes them; `auth-required` publishes them but accepts only signed-in users. `autoApprove` rules skip moderation.
- A comment is listed at once unless the table sets `moderation: manual`. There, a guest is told, in the page language, that it will appear once reviewed, and it is listed only after it is approved.
- A comment not yet published is marked **Awaiting review** for its author and moderators, or **Turned down** for moderators. The mark leaves once the comment is approved.
- An old config writing `true` or `false` for moderation: write `manual` for `true` and `auto` for `false`.
- Always on for guests: a hidden trap field and a limit of five comments per address per minute (then `429`). A post that fills the trap field answers `200` with `{ "success": true, "discarded": true }` and stores nothing.
- Past the link threshold a comment goes to moderation; a blocked word rejects it.
- A reply to a comment that does not exist, or that belongs to another record, gets `404`. A reply to a reply gets `422`. Reply to the top-level comment.

## Prove it live

Signed out, post a comment on `/articles/1` with a name and an email: you are told it will appear once reviewed. Approve it as an admin: it is listed.
