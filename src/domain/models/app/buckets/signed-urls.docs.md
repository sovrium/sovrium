# Signed URLs

> A URL that carries its own authorisation: what the signature binds, which files need one at all, and who may mint one.

Use when the person asks: "send a client a link to their contract", "show a private image in an email", "share a file without making people sign in", "revoke every file link".

## Operation

No operation ships for this yet: declare who may sign in the config below, then a program calls `POST /api/buckets/<name>/sign`.

## Config

```yaml
buckets:
  - name: documents
    permissions: { download: authenticated, sign: authenticated, signUpload: [admin] }
```

A signed URL fetches one private file without a session, from an image tag, an email or another service. Its token binds the bucket, path, operation and expiry; change any part and it stops working. `POST /api/buckets/<name>/sign` mints one with a session, `/sign/batch` signs several files in one call, and `GET /api/buckets/<name>/signed?path=…` serves the file with the token only. How to mint each: **Download URLs**, **Upload & Batch Signing**.

## Constraints on which files need one

- Only a private file needs one. `public: true` on a bucket makes its files public.
- `STORAGE_DEFAULT_ACCESS=public` makes every file public; `private` is the default.
- `STORAGE_PUBLIC_PATHS=assets/,avatars/,logos/` serves the files under those key prefixes with no session. A prefix is matched literally against the key; a `*` in it fails startup.
- Any other file answers `404` to an anonymous request.

## Constraints on who signs and the address

- The bucket's `sign` permission gates download URLs and `signUpload` gates upload URLs. Without them, only admin-equivalent roles sign.
- No session: `401`, unless the permission is `all`. With `sign: all`, anyone can mint a URL, signed in or not. To serve files to everyone, make the bucket public instead.
- A session whose role does not match: `404`.
- Every outstanding URL stops working when `AUTH_SECRET` (or the encryption key it falls back to) changes. Rotate it to revoke them all at once.
- A signed URL names the address the person holding it reached, never the internal one behind your proxy: the origin of `BASE_URL` when set; else, when `TRUSTED_PROXY_HOPS` declares a proxy, the scheme and host it forwards (`X-Forwarded-Proto`, `X-Forwarded-Host`); else the host the request was sent to. This holds for `/sign`, `/sign/batch` and the `signedUrl` of every attachment in a record response.
- Without a declared proxy, forwarding headers are ignored, so a local server keeps `http://localhost`. Behind a TLS-terminating proxy, set `BASE_URL` or `TRUSTED_PROXY_HOPS`, or links come out as `http://` and browsers block them on an https page.

## Prove it live

Mint a URL as a member, then open it in a private window: the file downloads. Change one character of `token`: it answers `403`.
