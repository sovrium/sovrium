# Download URLs

> Read access to exactly one stored path until a moment you choose: minted with a session, used without one.

Use when the person asks: "give me a link to this file valid for an hour", "email the invoice as a link", "a link that expires after a week".

## Operation

No operation ships for this yet: a program with a session calls the route below. Who may: the bucket's `sign` permission (**Bucket Permissions**).

## Config

```bash
curl -X POST https://app.example.com/api/buckets/documents/sign -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{ "path": "9f3c1e2a-7b44-4d10-9e21-8a6f0c1d2e3b-contract.pdf", "expiresIn": 3600 }'
```

```json
{
  "success": true,
  "signedUrl": "https://app.example.com/api/buckets/documents/signed?path=…&op=download&expires=…&token=…",
  "expiresAt": "2026-04-05T11:00:00Z",
  "operation": "download"
}
```

`path` is the upload's key. The URL then works alone, anywhere, until it expires. Transform parameters keep it valid: `<signedUrl>&width=200`.

## Constraints

- The body takes `path`, `operation`, `expiresIn`, `maxSize` and `contentType`. Another name answers `400` naming it, and no link is made.
- `expiresIn` runs from 60 seconds to seven days, an hour by default.
- It cannot be revoked, so keep it short: a minute for a redirect, an hour for an email. Changing the signing secret revokes every outstanding URL at once.
- Signing answers `400` for an empty `path` or an `expiresIn` out of range, `401` with no session, whether or not the bucket exists, and `404` with no signing permission, an unknown bucket or no file at that path.
- Using the URL answers `400` with nothing to check and `403` once it expired, when any query parameter was edited, or when it is an upload URL, whether or not the bucket exists. It answers `404` when the file was deleted meanwhile.
- A raster image shows inline. An SVG, or a file whose content is not the image its name says, downloads.
- Adding a `file-preview` display to a download link by hand answers `403`.

## Prove it live

Mint with `"expiresIn": 60`: the URL downloads the file with no session, and answers `403` a minute later.
