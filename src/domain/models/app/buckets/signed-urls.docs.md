# Signed URLs

> A URL that carries its own authorisation: what the signature binds, which files need one at all, and who may mint one.

A signed URL fetches one private file without a session, from an image tag, an email or another service. Its token binds the bucket, path, operation and expiry.

```http
POST /api/buckets/documents/sign         # with a session: returns the signed URL
GET  /api/buckets/documents/signed?path=… # with the token only: returns the file
```

`/sign/batch` signs several files in one call. Change any part of a signed URL and it stops working.

## Which files need one

Only a private file needs one. These make files public:

```bash
STORAGE_DEFAULT_ACCESS=private # public makes every file public
STORAGE_PUBLIC_PATHS=assets/,avatars/,logos/ # key prefixes served with no session
```

So does `public: true` on a bucket. Any other file answers `404` to an anonymous request.

## The address in a signed URL

A signed URL names the address the person holding it reached, never the internal one behind your proxy. It takes the origin of `BASE_URL` when you set it. Otherwise, when `TRUSTED_PROXY_HOPS` declares a proxy, it uses the scheme and host that proxy forwards (`X-Forwarded-Proto`, `X-Forwarded-Host`). Otherwise it uses the host the request was sent to. This holds for `/sign`, `/sign/batch` and the `signedUrl` of every attachment in a record response. Without a declared proxy, forwarding headers are ignored, so a local server keeps `http://localhost`. Behind a TLS-terminating proxy, set `BASE_URL` or `TRUSTED_PROXY_HOPS`, or links come out as `http://` and browsers block them on an https page.

## Who may mint one

The bucket's `sign` permission gates download URLs and `signUpload` gates upload URLs. Without them, only admin-equivalent roles sign. See **Bucket Permissions**.

:::details When signing is refused or URLs stop working

- No session: `401`, unless the permission is `all`. With `sign: all`, anyone can mint a URL, signed in or not. To serve files to everyone, make the bucket public instead.
- A session whose role does not match: `404`.
- A prefix in `STORAGE_PUBLIC_PATHS` is matched literally against the key. A `*` in it fails startup.
- Every outstanding URL stops working when `AUTH_SECRET` (or the encryption key it falls back to) changes. Rotate it to revoke them all at once.

:::
