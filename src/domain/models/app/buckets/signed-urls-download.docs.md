# Download URLs

> Read access to exactly one stored path until a moment you choose: minted with a session, used without one.

Mint a download URL with a session. It then works alone, anywhere, until it expires.

```http
POST /api/buckets/documents/sign
Content-Type: application/json
Cookie: <session>

{
  "path": "9f3c1e2a-7b44-4d10-9e21-8a6f0c1d2e3b-contract.pdf",
  "expiresIn": 3600
}
```

`path` is the upload's key. `expiresIn` runs from 60 seconds to seven days, an hour by default.

```json
{
  "success": true,
  "signedUrl": "https://app.example.com/api/buckets/documents/signed?path=…&op=download&expires=…&token=…",
  "expiresAt": "2026-04-05T11:00:00Z",
  "operation": "download"
}
```

It cannot be revoked, so keep it short: a minute for a redirect, an hour for an email.

:::details When signing or the URL fails

- Signing answers `400` for an empty `path` or an `expiresIn` out of range, `401` with no session, and `404` with no signing permission, an unknown bucket or no file at that path.
- Using the URL answers `403` once it expired, when any query parameter was edited, or when it is an upload URL. It answers `404` when the file was deleted meanwhile.
- Changing the signing secret revokes every outstanding URL at once.
- A raster image shows inline. An SVG, or a file whose content is not the image its name says, downloads. Adding a `file-preview` display to a download link by hand answers `403`.

:::

## Images on a signed URL

Transform parameters keep the URL valid.

```text
<signedUrl>&width=200
```
