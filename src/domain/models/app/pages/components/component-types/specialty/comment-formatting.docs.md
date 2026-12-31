# Comment Formatting, Files and Mentions

> What a writer can put in a comment: Markdown with a Formatting toolbar, attached files with thumbnails, and @mentions.

Use when the person asks: "let people bold text in comments", "let the team attach photos to a comment", "mention a colleague in a comment", "notify people when they are mentioned".

## Operation

No operation ships for this yet: edit the config below.

## Config

Formatting, files and mentions come with every thread a reader may write in; there is no key to turn them on.

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: reference, type: single-line-text }]
    permissions: { read: authenticated, comment: authenticated }
pages:
  - name: order
    path: /orders/:id
    dataSource: { table: orders }
    components:
      - { type: comments, table: orders } # a comment: Ships **Friday**, the vase is _fragile_.
```

## Constraints on formatting and mentions

- A comment is written in Markdown and drawn formatted, line breaks kept.
- A reader who may write gets a **Formatting** toolbar under the thread: Bold, Italic, Link, Bulleted list and Numbered list write the Markdown around the selection. Ctrl or Cmd with B or I does the same.
- Raw HTML, images, headings and tables stay plain text. Links carry `rel="nofollow ugc noopener"`.
- Typing `@` opens a list of the people who can read the record. A picked person is saved as a mention, which a comment automation filtered on `mentionsOnly` hears about. A name typed without picking stays plain text.
- A mention of someone who cannot read the record, or of a deleted account, shows as `@unknown user`.

## Constraints on files

- Signed-in writers can **Attach files**, up to 10 a comment. An image shows a WebP thumbnail 480 pixels wide, never wider than the image, made once and kept.
- An attached file shows as a download link with its name, type and size. A guest cannot attach files.
- A file larger than `STORAGE_MAX_FILE_SIZE` is refused in the box before anything is sent, with a message naming the limit. Raise the variable to accept larger files.
- Files are admitted like a form's uploads: each is checked as it arrives and counted among the uploads in progress, so a post may answer `503` with `Retry-After` while the server receives others.
- Only a signed-in person who may comment can send a post larger than `API_BODY_LIMIT_BYTES`. Anyone else's answers `413` before its files are read.
- A file whose name is empty, only dots, or carries a path or a control character is refused with `400`, and nothing of the post is kept. An empty file input sends no file.
- A file's address answers only to readers of the thread, and deleting the comment deletes its files.
- A signed-out visitor opens a published comment's files only where she reads the thread, on a table that takes guest comments. Elsewhere, a table everyone reads included, a file answers `404`.
- A person a record is shared with opens a comment's files at comment level and above, for published comments. A view-level share opens neither, and gets the same `404` as no share.

## Prove it live

Post "Ships **Friday**" with a photo attached on `/orders/1`: "Friday" shows in bold and the photo as a thumbnail with a download link.
