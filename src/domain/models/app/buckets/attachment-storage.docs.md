# Attachment Fields & Storage

> An attachment field stores a reference, not a file: which bucket the bytes land in, what the column holds, and which files a writer may attach.

Use when the person asks: "attach a contract PDF to each client", "store the photos of each property", "keep invoices' scans in their own bucket", "attach the file an automation produced".

## Operation

No operation ships for this yet: edit the config below. `add_field` has no attachment kind.

## Config

```yaml
buckets:
  - { name: documents, maxFileSize: 52428800, allowedMimeTypes: [application/pdf] }
tables:
  - name: contracts
    fields:
      - id: 1
        name: document
        type: single-attachment
        bucket: documents # omit for the built-in system bucket
        allowedFileTypes: [application/pdf] # the bucket's allowedMimeTypes applies too
        maxFileSize: 10485760 # so does the bucket's maxFileSize
```

An attachment field stores a file's key; the file lives in a bucket. `multiple-attachments` holds several. With `storeMetadata`, the column holds an object describing the stored file instead of its key. What a read returns, and the link to show: **Attachment Links**.

## Constraints on the field and its values

- A `bucket` the app does not declare is refused by `validate` and at start: `Table '<table>' field '<field>' references undefined bucket '<name>'`. `system` and `avatars` are always accepted.
- A key uploaded to another bucket, one the writer may not download, or one storage never recorded answers `400`, without saying whether the file exists.
- The key of a file attached to an AI chat is refused in every record.
- Attaching a file shares it with every reader of the record. In a bucket whose `download` admits every signed-in caller, any writer can attach any of its files: give `download` a condition naming who owns them.
- An inline `{ name, content }` value whose `content` is not base64, whose `name` holds `/`, `\` or `..`, or that breaks the field's or the bucket's limits, or `maxFiles`, answers `400` naming the column.
- An update accepts the file a field already holds, sent back as its key. Any other file it names is checked as a new one.
- A form's answers follow the same rules, in a repeating group too: the refusal names `<group>.<row>.<column>`, rows counted from 0.

## Constraints on automations

- A record step running as a person (`runAs: triggering-user`, or a run started by hand) is judged on that person's download right.
- A step acting for nobody (a webhook, a schedule, a record event) may attach only an inline value or a file an earlier step of the same run stored in the field's bucket. Files copied or moved in the run count as older files.
- The run keeps its files across a pause, unless a file changed meanwhile. An `automation/call` child run starts with none of its caller's files.
- A refused reference fails the step and writes nothing.

## Prove it live

`sovrium validate` refuses `bucket: contracts-files` when no such bucket is declared, naming the table and field. After a start, a record created with a key uploaded to `documents` reads back with its link; a key from another bucket answers `400`.
