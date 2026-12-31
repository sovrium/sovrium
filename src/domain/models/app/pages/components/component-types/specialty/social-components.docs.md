# Social Components

> The `comments` component: a record's comment thread, with its order, heading and live replies, and how sharing is composed from types that already exist.

Use when the person asks: "let the team comment on each ticket", "add a discussion under the article", "show the newest comments first", "hide the comments when there are none".

## Operation

No operation ships for this yet: edit the config below.

## Config

`display: thread` is the default: the comments, their pagination and a box to write one. Reference: shadcn/ui Item.

```yaml
tables:
  - name: tickets
    fields: [{ id: 1, name: subject, type: single-line-text }]
    permissions: { read: authenticated, comment: authenticated } # who may post
pages:
  - name: ticket
    path: /tickets/:id
    dataSource: { table: tickets }
    components:
      - type: comments
        table: tickets
        title: Discussion # a heading inside the thread's section
        sort: oldest # reads like a chat; newest is the other order
        limit: 20
        paginationStyle: loadMore
        placeholder: 'Add a comment…'
        hideWhenEmpty: true
        emptyText: No comments yet. Start the discussion.
```

<!-- sovrium:options type:comments -->

## Constraints on the thread

- It follows the table's `comment` permission. On a collection page it finds the record and the table by itself.
- Signed-in readers with the `comment` permission can write. Authors edit and delete their own comments, and admins delete any. A comment holds up to 10,000 characters.
- `hideWhenEmpty: true` hides an empty thread from readers who cannot comment. A reader who can comment still sees the box.
- Write the heading as `title`, not as a `text` above the thread, so it disappears with the thread. `title` accepts a `$t:` key.
- `sort` is the order every reader gets; the thread shows no control to change it. `oldest` opens on the latest comments, the box right below them; older comments load above as the reader scrolls up.
- `emptyText` defaults to "No comments yet" on a thread.
- For a signed-in reader, another member's reply appears without a reload. A visitor's thread reads once.
- A comment your app writes, from an automation step with no `runAs`, reads your app's name (`displayName`, else `name`) and its initial.
- Every key works beside `type` or in `props`. When both are set, the one beside `type` wins.
- A key belonging to the other display is ignored, with no error. Only a thread reads `placeholder`, `limit`, `sort`, `paginationStyle`, `title` and `hideWhenEmpty`.

## Constraints on sign-in and sharing

- A signed-out visitor sees a **Sign in to comment** link in place of the box when the table's `comment` is `authenticated`. The link reads in the page language and leads to your sign-in page, then back to the page's path, without its query.
- There is no `sharing` type, and `type: sharing` is refused. Build share controls from `link` and `button` components with `navigate` interactions, and a clipboard interaction for copying the link.
- Formatting, files and mentions, guests, and the count have their own pages: **Comment Formatting, Files and Mentions**, **Guest Comments**, **Comment Counts**.

## Prove it live

Sign in, open `/tickets/1` and post "Looks good": it appears under Discussion. From a second signed-in session, it shows without a reload.
