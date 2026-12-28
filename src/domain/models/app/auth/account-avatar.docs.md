# Profile Avatars

> A signed-in user's own profile picture: two endpoints with no user id in their path, and an image URL nothing else may write.

Use when the person asks: "let users upload a profile picture", "add a change my photo button", "show the user's avatar".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: account
    path: /account
    access: authenticated
    components:
      - { type: avatar, src: $session.image, label: $session.name, size: lg }
      - type: file-upload
        accept: image/png,image/jpeg,image/webp
        maxFileSize: 5242880 # refuse a wrong file before it is sent
        uploadAction: /api/account/avatar
        props: { label: Change picture }
        onSuccess: { type: toast, variant: success, message: Picture updated }
        onError: { type: toast, variant: destructive, message: The picture could not be uploaded }
      - type: button
        content: Remove picture
        action:
          {
            type: fetch,
            url: /api/account/avatar,
            method: DELETE,
            onSuccess: { type: toast, variant: success, message: Picture removed },
          }
buckets:
  - { name: avatars, public: true, maxFileSize: 2097152 } # optional: logged-out visitors see pictures too
```

A signed-in user sets her picture with `POST /api/account/avatar` (a `file` field). The answer is `201` with the URL, stored on the user's `image`. `DELETE /api/account/avatar` clears it and answers `200`, even when there was none. There is no user id in the path, so nobody can write another person's avatar. Each write draws the avatar again, with nothing to declare.

## Constraints

- Accepted: PNG, JPEG and WebP, up to 5 MB or the `avatars` bucket's `maxFileSize`. Sovrium reads the file's real format and ignores the filename and the declared content type.
- No session: `401`. No `file` field in the body: `400`. Not a decodable PNG, JPEG or WebP: `400`. Over the bucket's cap, or over 5 MB: `413`, as it arrives. A refused upload leaves the current avatar in place.
- With no `avatars` bucket, Sovrium keeps avatars in a private store of its own and serves them to any signed-in caller; an anonymous caller gets `404`. A bucket named `avatars` replaces those rules with its own (**Buckets Overview**).
- `image` cannot be set by hand. A non-null `image` sent to the update-user endpoint, sign-up or the admin user endpoints answers `400`, even a URL into your own bucket. Upload through the avatar endpoint instead.
- `image: null` clears the picture. Leaving `image` out leaves it alone.
- Erasing an account removes its stored avatar.

## Prove it live

`curl -X POST https://app.example.com/api/account/avatar -H "Cookie: $SESSION" -F "file=@portrait.png"` answers `201` with the URL, and `/account` shows the new picture.
