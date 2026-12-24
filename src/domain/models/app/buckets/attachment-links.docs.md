# Attachment Links

> What a record read returns for an attachment: a signed link on a private bucket, a plain URL on a public one, and why the key, not the link, is the durable handle.

Use when the person asks: "show the attached PDF on the client page", "get a download link for a record's file", "why did the file link stop working?", "show a thumbnail of the attached photo".

## Operation

No operation ships for this yet: a read returns the link, as below. The field is declared in **Attachment Fields & Storage**.

## Config

```json
{
  "id": 1,
  "fields": {
    "document": {
      "key": "9f3c1e2a-7b44-4d10-9e21-8a6f0c1d2e3b-contract.pdf",
      "signedUrl": "https://app.example.com/api/buckets/documents/signed?path=…&op=download&expires=…&token=…",
      "signedUrlExpiresAt": "2026-04-05T11:00:00Z"
    }
  }
}
```

A read adds a link to each attachment. On a private bucket it is a signed URL valid for an hour, as above.

## Constraints

- A public bucket, or `STORAGE_DEFAULT_ACCESS=public`, gives a plain `url` that never expires.
- Keep the key, not the URL, and re-read the record for a fresh link.
- On a page, `$record.<attachment>` gives the same link, minted for each page view.
- A `storeMetadata` value holds the file's `filename`, its `mimeType` (read from its content, not its name), its `size` in bytes and its `url`, `/api/buckets/<bucket>/files/<key>`. The key is the last segment of that `url`.
- A read from a private bucket adds `key`, `signedUrl` and `signedUrlExpiresAt` to a `storeMetadata` value. A read from a public bucket returns the object as stored.
- A file sent through a form is stored with its key too, so its readers get the same signed link.
- Append transform parameters to a signed URL for a resized image, and it stays valid: `<signedUrl>&width=150&height=150&fit=inside`.
- When files go away: **File Lifecycle & Quotas**.

## Prove it live

`GET /api/tables/contracts/records/1` returns `signedUrl` and `signedUrlExpiresAt` an hour ahead; opening `signedUrl` with no session downloads the PDF.
