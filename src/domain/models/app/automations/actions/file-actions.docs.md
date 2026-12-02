# File Actions

> Fourteen operators over storage: moving files, reading their metadata, writing CSV, and the closed spreadsheet subset that decides which workbooks are read.

File actions work on the app's storage, on the local disk or an object store.

```yaml
- name: saveAttachment
  type: file
  operator: upload
  props:
    source: '{{trigger.data.body.attachment_url}}'
    bucket: message_files # the bucket of the column it goes to
    headers: { X-API-KEY: $env.MESSAGING_API_KEY } # sent with the download, never recorded
```

A later `record/update` writes `{{steps.saveAttachment.key}}` into the attachment column. Without `bucket`, the file is temporary and an attachment column refuses it.

## Storage

| Operator   | Props                                                    | Does                       |
| ---------- | -------------------------------------------------------- | -------------------------- |
| `upload`   | `source`, `path?`, `bucket?`, `contentType?`, `headers?` | Uploads a file to storage  |
| `download` | `key`                                                    | Downloads a stored file    |
| `delete`   | `key`                                                    | Deletes a stored file      |
| `copy`     | `sourceKey`, `destinationKey`                            | Copies a stored file       |
| `move`     | `sourceKey`, `destinationKey`                            | Moves or renames a file    |
| `list`     | `prefix`, `limit?`                                       | Lists files under a prefix |

An `upload` `source` is a storage key, a `data:` URI or an `http(s)` URL. A copy or a move keeps the source's bucket.

:::details When storage steps are refused

- A file larger than 100 MiB is neither stored nor read, nor are packed files over 100 MiB in total. The output carries the error, and nothing is written.
- A URL source on a private, loopback or link-local address, or redirecting to one, carries `invalid_outbound_url_<reason>`. Up to five redirects are followed; `headers` are dropped on a redirect to another origin. Use `https://`, so headers are not sent in clear.
- A `bucket` the app does not declare refuses the app at start. It is written literally, never as a template.
- A `path` with an empty, `.` or `..` segment, or a backslash, fails the step. A `path` holding a file the automation did not store is kept, and the step fails.
- A `move` onto its own key fails with `file.move destinationKey must differ from sourceKey`.

:::

:::details What a run started by hand may reach

- It reaches stored files as its starter: a file in a bucket she may not download, in a table attachment field's bucket, or attached to an AI chat, reads `Resource not found`, unless an earlier step of the run wrote it. An attachment key a `record/read` returned her is readable.
- `delete` and a `move` remove only files the run wrote, or that the bucket's `delete` permission lets her remove. A table's attachment files are never removed.
- `copy`, `move`, `generateCsv`, `compress` and `transformImage` never write over a file the run did not write.
- A file holding bytes that existed before the run cannot be attached to a record by a step that writes as nobody (a webhook, a schedule).
- `list` leaves out the keys she may not reach. An admin reaches every file.

:::

## Metadata and signed links

| Operator      | Props                                             | Does                                            |
| ------------- | ------------------------------------------------- | ----------------------------------------------- |
| `getMetadata` | `key`                                             | Reads a stored file's metadata, not its bytes   |
| `signUrl`     | `key`, `expiresIn?`, `operation?`, `contentType?` | Mints a time-limited URL for download or upload |

`getMetadata` reads a file's catalogue entry:

| Key            | Always present | Holds                                                                                                                                                     |
| -------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`          | yes            | The storage key that was read                                                                                                                             |
| `contentType`  | yes            | The stored content type, for example `image/png`                                                                                                          |
| `size`         | yes            | The size in bytes, a number                                                                                                                               |
| `lastModified` | yes            | When the file was stored, an ISO 8601 timestamp                                                                                                           |
| `uploadedBy`   | no             | The id of the user who uploaded it: signed in, or through one of their API keys. Absent when nobody is recorded: an anonymous form, an automation, a seed |
| `generatedBy`  | no             | The name of the automation whose document action wrote it. Absent for any other file                                                                      |

`list` returns `{ key }` entries only; `prefix` is a plain string prefix (`projects/20` lists `projects/2026/brief.txt`).

A signed link points at the app itself and opens the file for anyone who holds it, until it expires (one minute to seven days).

:::details Signed link risks

- Never build `key` from trigger or webhook values: the sender could sign a link to any stored file. Take the key from a record the run read.
- The link appears in the run history.
- An upload URL writes into the private `system` bucket and refuses a key that already holds a file.

:::

## Generation

| Operator      | Props                                                                           | Does                       |
| ------------- | ------------------------------------------------------------------------------- | -------------------------- |
| `generateCsv` | `data`, `filename`, `columns?`, `delimiter?`, `includeHeaders?`, `destination?` | Writes a CSV from an array |

`generateCsv` quotes values holding the delimiter, a quote or a line break, and prefixes a text cell starting with `=`, `+`, `-` or `@` with `'`, so a spreadsheet reads it as text. PDFs, images and workbooks come from **Document Actions**.

## Parsing and transforming

| Operator         | Props                                                                                                                                      | Does                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `parseCsv`       | `source?`, `key?`, `content?`, `columns?`, `skipRows?`, `delimiter?`                                                                       | Parses CSV into rows                |
| `parseXlsx`      | `source?`, `key?`, `sheet?`, `header?`, `range?`, `skipRows?`                                                                              | Parses a worksheet into rows        |
| `extractText`    | `key?` or `source?` (one is required), `format?`                                                                                           | Extracts text from a document       |
| `transformImage` | `key?` or `source?` (one is required), `operation?`, `width?`, `height?`, `fit?`, `format?` or `outputFormat?`, `quality?`, `destination?` | Resizes or converts an image        |
| `compress`       | `keys?` or `files?` (one is required), `filename?`, `destination?`                                                                         | Zips several files into one archive |
| `extractAudio`   | `source`, `destination?`                                                                                                                   | Copies a video's audio track out    |

<!-- sovrium:options FileActionSchema -->

`parseCsv` takes one of `source`, its alias `key`, or inline `content`. `skipRows` drops leading lines; the next line is the header. Without `delimiter`, it is detected from the first line, outside quotes.

### Spreadsheets: a closed subset

`parseXlsx` reads strings, numbers, booleans, dates (as ISO 8601) and formulas as their cached value, never evaluated. The output lists every sheet name, so a first call discovers the sheets and a second picks one.

```yaml
- name: importSheet
  type: file
  operator: parseXlsx
  props:
    source: '{{trigger.data.key}}'
    sheet: Orders
    header: true
    range: 'A1:F500'
```

:::details When a workbook is refused

- A chart, a drawing, an embedded image, a pivot table or a macro is refused by name: convert the file. Styling is ignored.
- More than 2,000 entries, over 100 MiB expanded, or a part claiming over 200 times its compressed size fails the step.

:::

### Images and audio

```yaml
- name: thumbnail
  type: file
  operator: transformImage
  props:
    source: '{{upload.result.key}}'
    width: 320
    format: webp
    quality: 70
```

With no format, a conversion writes WebP; a plain resize keeps the source format.

```yaml
- name: audio
  type: file
  operator: extractAudio
  props:
    source: '{{trigger.data.record.recording}}'
    destination: 'calls/audio/{{trigger.data.record.id}}.m4a'
```

`extractAudio` copies a video's audio track without re-encoding: AAC gives `.m4a`, Opus or Vorbis `.webm`. `ai/transcribe` does this by itself.

:::details When an image or audio step fails

- A number passed as text from code (`width: '800'`), or an `operation`, `fit` or format outside its list, is refused naming it.
- There is no MP3 or WAV output. A video with no audio track, or an unsupported codec, fails the step.

:::
