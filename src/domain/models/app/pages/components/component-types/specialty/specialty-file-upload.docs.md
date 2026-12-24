# File Upload Control

> `file-upload` picks files, with an optional drop area or a compact toolbar button, sends them to a bucket or your own address, and reports each file's outcome.

Use when the person asks: "let clients upload their contract", "a drop area for up to five photos", "an Upload button next to the search box", "change my profile picture".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
buckets:
  - name: contracts
pages:
  - name: contracts
    path: /contracts
    components:
      - type: file-upload
        accept: 'application/pdf,image/*' # MIME types or extensions
        maxFiles: 5
        maxFileSize: 10485760 # in bytes
        dropZone: true
        uploadAction: /api/buckets/contracts/files
        props: { label: Upload } # a $t: key, or literal text
        onSuccess:
          {
            type: toast,
            variant: success,
            message: Contract uploaded,
            navigate: /contracts?file=$response.filename,
          }
        onError: { type: toast, variant: error, message: "Couldn't upload {file}." } # carries a Retry
```

<!-- sovrium:options type:file-upload depth=2 -->

## Constraints on sending

- `accept` takes MIME types or extensions (`image/*,.pdf`), `maxFiles` caps the count, `maxFileSize` is in bytes, and `uploadAction` is the address the files are sent to.
- `onSuccess` runs like a `fetch` button's: its toast, then `status`, `close` and `navigate`, which can quote the answer through `$response.<field>`.
- A failed file stays listed with Retry and Remove. In the `onError` message, `{file}` names the file that failed.
- Uploading to a bucket (`/api/buckets/<name>/files`) without `accept` or `maxFileSize` uses the bucket's own types and size cap. The bucket enforces them on the server; `accept` and `maxFileSize` only guide the picker.
- Setting either `accept` or `maxFileSize` stops the control from reading the bucket's limits. State both, or neither.
- A file over `maxFileSize`, or of a type `accept` does not list, is rejected with an error before it is sent.
- Pointed at `/api/account/avatar`, the upload sets the signed-in visitor's profile picture: **Profile Avatars**.

## Constraints on its look

- `dropZone: true` draws a drop area that names the accepted types and limits in plain words (`image/*` reads "images"). Its Browse files button is its one keyboard stop; Enter or Space opens the file picker.
- `compact: true` draws only the button, so it fits beside a search box. The outcome shows as a toast, and the accepted types and size cap read on one line after it (`PNG, JPEG, PDF · 10 MB each`).
- Refused at load: `compact: true` with `dropZone: true`. Choose one.
- Rename the built-in texts with `sovrium.fileUpload.button`, `sovrium.fileUpload.noFile` and `sovrium.fileUpload.fileCount`.

## Prove it live

On `/contracts`, drop a PDF: "Contract uploaded" shows, and `GET /api/buckets/contracts/files` lists it.
