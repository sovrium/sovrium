# Social Components

> Threaded record comments, public guest comments, the inline comment count, and how sharing is composed from types that already exist.

`comments` draws a record's comment thread, or just its count. It follows the table's `comment` permission. On a collection page it finds the record and the table by itself.

```yaml
components:
  - type: comments
    limit: 20
    sort: newest
    paginationStyle: loadMore
    props: { placeholder: 'Add a comment…' }
  - type: comments
    display: count
    format: '{count} comments'
    emptyText: 'No comments yet'
```

## The thread

`display: thread` is the default: the comments, their pagination and a box to write one. Reference: shadcn/ui Item. Signed-in readers with the `comment` permission can write. Authors edit and delete their own comments, and admins delete any. A comment holds up to 10,000 characters.

```yaml
- type: comments
  title: $t:apps.comments.title # a heading inside the thread's section
  hideWhenEmpty: true
  emptyText: No comments yet. Start the discussion.
```

`hideWhenEmpty: true` hides an empty thread from readers who cannot comment. A reader who can comment still sees the box. Write the heading as `title`, not as a `text` above the thread, so it disappears with the thread.

Typing `@` opens a list of the people who can read the record. A picked person is saved as a mention, which a comment automation filtered on `mentionsOnly` hears about. A name typed without picking stays plain text.

:::details What a thread shows or ignores

- A signed-out visitor sees a **Sign in to comment** link in place of the box when the table's `comment` is `authenticated`.
- A mention of someone who cannot read the record, or of a deleted account, shows as `@unknown user`.
- A key belonging to the other display is ignored, with no error. Only a thread reads `placeholder`, `limit`, `sort`, `paginationStyle`, `title` and `hideWhenEmpty`; only a count reads `format`.
- `emptyText` defaults to "No comments yet" on a thread and "0 comments" on a count.
- `placeholder` is read only from `props`. The other keys work beside `type` or in `props`.

:::

<!-- sovrium:options type:comments -->

## Guest comments

When the table's comment settings allow guests, the form also asks for a name and an email. The table's settings choose moderation, replies and spam rules:

| Concern         | Behaviour                                                                                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Guest fields    | Name required, 1–100 characters; email required when guest email is required (the default).                                                                                                                                   |
| Threading       | On, a single-level Reply appears on top-level comments. Off (the default), the thread is flat.                                                                                                                                |
| Moderation      | `manual` holds new comments for an admin (the built-in `admin` or the app's top role) to approve; `auto` publishes them; `auth-required` publishes them but accepts only signed-in users. Auto-approve rules skip moderation. |
| Spam protection | A hidden trap field and a limit of five comments per address per minute (then `429`), always on for guests; a link threshold that sends a comment to moderation; and blocked words that reject.                               |

A guest can read the thread only where the table's `read` is `all`, and post only where `comment` is `all` too. Elsewhere a signed-out visitor gets `401`.

:::details Guest posts that are refused

- Under `auth-required`, a signed-out visitor gets `401` whatever she sends.
- A post that fills the trap field answers `200` with `{ "success": true, "discarded": true }` and stores nothing.
- A reply to a comment that does not exist, or that belongs to another record, gets `404`. A reply to a reply gets `422`. Reply to the top-level comment.
- An old config writing `true` or `false` for moderation: write `manual` for `true` and `auto` for `false`.

:::

## The count

`display: count` draws one inline total of approved comments. In a list, each row counts its own record.

```yaml
components:
  - type: comments
    display: count
    format: '{count} replies'
    emptyText: 'Be the first to comment'
```

:::details `commentCount` was withdrawn

- `type: commentCount` is refused at startup. Rename the `type` to `comments` and add `display: count`. `format` and `emptyText` carry over.

:::

## A thread that follows its record

For a signed-in reader, another member's reply appears without a reload. A visitor's thread reads once.

```yaml
- type: comments
  table: tickets
```

A comment awaiting moderation shows only to moderators and its author.

## Sharing

There is no `sharing` type, and `type: sharing` is refused. Build share controls from `link` and `button` components with `navigate` interactions, and a clipboard interaction for copying the link.
