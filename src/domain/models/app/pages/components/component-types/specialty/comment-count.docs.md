# Comment Counts

> The `comments` component with `display: count`: one inline total of approved comments, worded in the page language or by your own forms.

Use when the person asks: "show how many comments each post has", "show 3 replies under the title", "say Be the first to comment when there are none".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: posts
    fields: [{ id: 1, name: title, type: single-line-text }]
    permissions: { read: all, comment: authenticated }
pages:
  - name: post
    path: /posts/:id
    dataSource: { table: posts }
    components:
      - type: comments
        display: count
        format: { one: '{count} reply', other: '{count} replies' } # other is required
        emptyText: 'Be the first to comment'
```

## Constraints

- The count is the same number for every reader. A comment awaiting review is left out, even for its author, and the count moves once it is approved.
- In a list, each row counts its own record.
- With no `format`, a count reads in the page language and agrees with its number: "1 comment", "2 comments", "1 commentaire".
- A `format` string, such as `'{count} comments'`, is applied as written, for every number.
- A `format` map words each plural form of the page language. Only `other` is required; a form the map leaves out reads the `other` wording.
- At zero, `emptyText` wins over the map when you set it. Without it, zero reads in the count's own words ("0 comments" in English).
- Only a count reads `format`; a key belonging to the thread is ignored, with no error.
- Refused at startup: `type: commentCount`. Rename the `type` to `comments` and add `display: count`. `format` and `emptyText` carry over.

## Prove it live

Open `/posts/1` with no comment: "Be the first to comment". Post one and approve it: "1 reply".
