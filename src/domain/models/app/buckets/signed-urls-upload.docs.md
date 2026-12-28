# Upload & Batch Signing

> Getting bytes into storage without routing them through the application server, and minting many URLs in one round trip.

Use when the person asks: "let the browser upload straight to storage", "a link a supplier can upload their invoice to", "get links for all the photos at once".

## Operation

No operation ships for this yet: a program with a session calls the routes below. Who may: the bucket's `signUpload` permission, admins only by default (**Bucket Permissions**).

## Config

```bash
curl -X POST https://app.example.com/api/buckets/uploads/sign -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{ "path": "uploads/user-123/profile-photo.jpg", "operation": "upload", "expiresIn": 600,
        "contentType": "image/jpeg", "maxSize": 5242880 }'
curl -X POST https://app.example.com/api/buckets/photos/sign/batch -H "Cookie: $SESSION" \
  -H "Content-Type: application/json" \
  -d '{ "files": [ { "path": "photo-1.jpg", "expiresIn": 3600 }, { "path": "photo-2.jpg", "expiresIn": 3600 },
        { "path": "uploads/new.jpg", "expiresIn": 600, "operation": "upload", "contentType": "image/jpeg", "maxSize": 5242880 } ] }'
```

An upload URL lets a browser write one file to one path with `PUT`, straight to storage. The file lands at exactly `path`, recorded as uploaded by whoever signed. `/sign/batch` mints up to a hundred URLs at once, each entry shaped like a single request.

## Constraints on upload URLs

- `maxSize` defaults to 10 MB, capped by the bucket's own limit.
- Anyone holding it can write until it expires. Keep it short, and always set `contentType` and `maxSize`.
- Signing answers `409` when the path already holds a file. Replace a file through the upload route instead.
- Signing answers `400` for a `contentType` the bucket's `allowedMimeTypes` does not list, or a `path` that breaks the explicit-path rules of an upload.
- Writing answers `400` for another content type, `413` above `maxSize`, `409` when another permit wrote the path first, `403` after expiry or when the URL was edited, and `404` when another bucket owns the key.
- An upload URL cannot be revoked. Changing the signing secret voids every outstanding URL at once.

## Constraints on batches

- `expiresIn`, `maxSize` and `contentType` go in each entry. Beside `files`, or under another name, they answer `400` naming them, and nothing is signed.
- A download entry whose file is missing comes back with an error, and the rest are signed. An upload entry whose path holds a file comes back with `error: 'conflict'`.
- The whole batch answers `404` signed in, or `401` signed out, when the caller lacks `sign` for a download entry or `signUpload` for an upload entry.
- The whole batch answers `400` for more than a hundred entries, an entry with no `path` (`Missing path`), an upload path that breaks the path rules, a type the bucket refuses, or a lifetime or size out of range.

## Prove it live

`curl -X PUT --data-binary @photo.jpg -H "Content-Type: image/jpeg" "$SIGNED_URL"` stores the photo; the same `PUT` again answers `409`.
