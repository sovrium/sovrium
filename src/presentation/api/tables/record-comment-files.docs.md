# Comment Files and Counts

> Attach files to a record comment, download them, and count a record's published comments, one record or many at once.

Use when the person asks: "attach the signed delivery note to my comment", "show a comment count on each row", "how many comments does this order have", "a thumbnail of the photo in the comment".

## Operation

No operation ships for this yet: post the comment as `multipart/form-data`, one `files` part each; the comment and its files are stored together. Each file comes back in `attachments` with its `url`.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/tables/orders/records/123/comments \
  -F content='Signed delivery note.' -F files=@delivery-note.pdf
curl -b cookies.txt http://localhost:3000/api/tables/orders/records/123/comments/count
# {"count":2}
```

A file downloads from `GET …/comments/:commentId/attachments/:attachmentId`. Several counts read in one `POST /api/reads`:

```json
{
  "reads": [
    { "key": "order-123", "path": "/api/tables/orders/records/123/comments/count" },
    { "key": "order-124", "path": "/api/tables/orders/records/124/comments/count" }
  ]
}
```

## Constraints on files

- At most 10 files a comment, each within `STORAGE_MAX_FILE_SIZE`. More files answers `400`, a larger file `413`, and nothing is stored.
- A signed-out guest cannot attach files: her post answers `400`.
- `type` is what the file's content is, whatever its name says, and the file is served as that type.
- Add `?width=480` to an image's `url` for a WebP thumbnail.
- The `url` answers `404` to anyone who may not read the comment, a visitor included. While the record is in the trash it answers `404` to everyone, and again once the record is restored; after a permanent delete it is gone.
- Deleting the comment deletes its files, and so does deleting its record for good. Erasing an account deletes the files its owner attached, and every comment, with its files, on the records the erasure deletes.

## Constraints on counts

- The count is the record's published comments, the same for every reader of its thread.
- A comment awaiting review is left out, even for its author.

## Prove it live

After the multipart post, the comment's `attachments[0].url` downloads `delivery-note.pdf`, and `comments/count` has gone up by one.
