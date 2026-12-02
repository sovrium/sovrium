# Profile Avatars

> A signed-in user's own profile picture: two endpoints with no user id in either path, and an image URL nothing else may write.

A signed-in user sets their own picture with `POST /api/account/avatar`. There is no user id in the path, so nobody can write another person's avatar.

```bash
curl -X POST https://app.example.com/api/account/avatar \
  -H "Cookie: $SESSION" \
  -F "file=@portrait.png"
```

The answer is `201` with the URL, stored on the user's `image`. `DELETE /api/account/avatar` clears it and answers `200`, even when there was none.

## A "change my picture" control

An `avatar` shows `$session.image`, a `file-upload` posts to the endpoint, and a `button` sends `DELETE`. Each write draws the avatar again, with nothing to declare.

```yaml
pages:
  - name: account
    path: /account
    access: authenticated
    components:
      - type: container
        props: { id: account-picture }
        children:
          - { type: avatar, src: $session.image, label: $session.name, size: lg }
      - type: file-upload
        accept: image/png,image/jpeg,image/webp
        maxFileSize: 5242880 # refuse a wrong file before it is sent
        uploadAction: /api/account/avatar
        props: { label: Change picture }
        onSuccess:
          type: toast
          variant: success
          message: Picture updated
        onError:
          type: toast
          variant: destructive
          message: The picture could not be uploaded
      - type: button
        variant: ghost
        content: Remove picture
        action:
          type: fetch
          url: /api/account/avatar
          method: DELETE
          onSuccess:
            type: toast
            variant: success
            message: Picture removed
```

## Where the picture is stored

You declare nothing. Sovrium keeps avatars in a private store of its own and serves them to any signed-in caller. An anonymous caller gets `404`.

To change the rules, declare a bucket named `avatars`. Its rules apply instead.

```yaml
buckets:
  - name: avatars
    public: true # logged-out visitors see pictures too
    maxFileSize: 2097152
```

## Accepted files

PNG, JPEG and WebP, up to 5 MB or the `avatars` bucket's `maxFileSize`. Sovrium reads the file's real format and ignores the filename and the declared content type.

:::details When an upload or an `image` write is refused

| Outcome                             | Status |
| ----------------------------------- | ------ |
| No session                          | `401`  |
| No `file` field in the body         | `400`  |
| Not a decodable PNG, JPEG or WebP   | `400`  |
| Over the bucket's cap, or over 5 MB | `413`  |

- A refused upload leaves the current avatar in place.
- `image` cannot be set by hand. A non-null `image` sent to the update-user endpoint, sign-up or the admin user endpoints answers `400`, even a URL into your own bucket. Upload through the avatar endpoint instead.
- `image: null` clears the picture. Leaving `image` out leaves it alone.

:::

Erasing an account removes its stored avatar.

## Related reading

- **Buckets Overview**: declaring a bucket and its rules.
