# Connection Operation Written Bodies

> A connection operation that sends its body as written: a CSV file, an XML document, or a file's bytes beside its metadata, with parameters filling placeholders.

Use when the person asks: "upload a file to Google Drive with its name", "post a CSV to the API", "the endpoint wants XML, not JSON".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: DRIVE_CLIENT_ID }, { key: DRIVE_CLIENT_SECRET }]
connections:
  - name: drive
    type: oauth2
    props:
      {
        provider: google,
        clientId: $env.DRIVE_CLIENT_ID,
        clientSecret: $env.DRIVE_CLIENT_SECRET,
        scopes: [https://www.googleapis.com/auth/drive.file],
      }
    baseUrl: https://www.googleapis.com
    operations:
      - name: upload-file
        method: POST
        path: /upload/drive/v3/files?uploadType=multipart
        params:
          name: { in: body, type: string, required: true }
          mimeType: { in: body, type: string, required: true }
          file: { in: body, type: string, required: true }
        body:
          kind: multipart-related
          parts:
            - {
                contentType: application/json; charset=UTF-8,
                content: '{"name": {{params.name}}, "mimeType": {{params.mimeType}}}',
              }
            - { contentType: '{{params.mimeType}}', file: '{{params.file}}' }
```

## Constraints

- `kind: raw` sends one payload under `contentType`: `content` written in the operation, or the bytes of a `file`.
- `kind: multipart-related` sends its `parts` in order, each with its own `contentType` and `content` or `file`. Sovrium generates the boundary.
- Parameters declared `in: body` fill `{{params.<name>}}` placeholders. `file` is a storage key, a `data:` URI or an `https://` URL, usually `{{params.file}}`.
- In a JSON content type a placeholder becomes the JSON encoding of the value, so write `{"name": {{params.name}}}` with no quotes of your own. Elsewhere the value is inserted as text.
- Each body or part takes exactly one of `content` and `file`.
- A placeholder naming a parameter not declared `in: body` refuses the config at load.
- A file that cannot be read at run time (nothing stored under the key, or a URL the outbound guard refuses) fails the step, naming the file. Nothing is sent.

## Prove it live

A `connection/call` step with `operation: upload-file` answers `steps.<name>.response.status` `200`, and the file appears in Drive under its `name`.
