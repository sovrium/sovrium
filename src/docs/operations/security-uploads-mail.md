# Upload and Mail Safeguards

> Who may upload, download and delete files when a bucket says nothing, the upload size caps, how form files are kept, and the TLS rule for outgoing mail.

Use when the person asks: "who can upload files to my app?", "visitors should send a file with the form", "turn off file uploads in forms", "my mail server refuses the connection".

## Operation

No operation ships for this yet: edit the config below. Every bucket rule: **Bucket Permissions**.

## Config

```yaml
buckets:
  - name: invoices
    maxFileSize: 10485760 # 10 MB instead of 100 MB
    allowedMimeTypes: [application/pdf]
    permissions: { upload: [admin, member], delete: [admin] }
```

## Defaults when a bucket says nothing

- **Upload**: any signed-in user on a private bucket; administrators only on a `public: true` bucket.
- **Delete and replace**: the uploader and administrators.
- **Download**: any signed-in user; `public: true` opens it to everyone.
- A single upload is capped at 100 MB unless a bucket's `maxFileSize` or `STORAGE_MAX_FILE_SIZE` says otherwise. `allowedMimeTypes` restricts types, and `STORAGE_MAX_TOTAL_SIZE` caps all files together.

## Constraints with no sign-in, and form files

- A public bucket takes no upload until it declares one. Nobody owns its files, so a visitor deletes or replaces one only under `delete: all` (or `upload: all` to replace). A refused delete answers `404`.
- The built-in `system` bucket still takes a visitor's form attachment, but a visitor can never delete or replace one.
- A form stores a file only under a field it declares that takes a file. A file under any other name refuses the whole submission.
- `SOVRIUM_FORM_FILE_UPLOADS=off` turns off file questions on every form. An app whose form asks for a file then stops at start, naming the form and question. Any value other than `on` or `off` stops the start.
- Who may export a table's records in bulk, and which card numbers or national ids a table refuses or masks: **Data Protection**.

## Constraints on mail

- Mail to a server on another machine must use TLS: port 465 or `SMTP_SECURE=true`, or a STARTTLS upgrade before anything is sent. `SMTP_ALLOW_PLAINTEXT=1` lifts this for a relay on your own network.
- With no mail server, an unsent message is printed whole only on a strictly local server with `NODE_ENV` not `production`. Anywhere else the log gets the recipient and subject, with every link removed.

## Prove it live

A 12 MB file sent to `invoices` is refused; a visitor's delete of a file they may not delete answers `404`.
