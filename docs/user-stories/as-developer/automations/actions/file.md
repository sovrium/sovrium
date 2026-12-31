# Action Types: File Actions

> **Feature Area**: Automations - File Actions
> **Schema**: `src/domain/models/app/automations/actions/file/index.ts`

## Overview

File actions provide storage operations, file generation, parsing, and transformation capabilities within automations. The operators below cover storage, metadata and access, generation, parsing, images, archives and audio.

### Shared Behavior

- **Result shape**: All file actions return `{ key, filename, contentType, size, signedUrl? }` in `{{steps.actionName.result}}`
- **Storage key default**: File results pass storage keys between steps (not in-memory binary data)
- **Temp storage**: Files without `destination` are stored under `tmp/automations/` and are swept once they age past `STORAGE_TEMP_CLEANUP_AFTER` — see [US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP](#us-automations-actions-file-temp-cleanup-temp-storage-cleanup) for the trigger model and its limits

### Configuration

| Variable                     | Required | Description                                                                                            | Default          |
| ---------------------------- | -------- | ------------------------------------------------------------------------------------------------------ | ---------------- |
| `STORAGE_TEMP_CLEANUP_AFTER` | No       | Age at which a temp automation file becomes eligible for sweeping (ms). `0` disables sweeping entirely | `86400000` (24h) |

> The sweep lives in `src/application/use-cases/buckets/sweep-temp-storage.ts` and runs from the
> single upload seam in `src/application/use-cases/automations/action-handlers/file/support.ts`, so
> every operator that writes a temp file triggers it. It is best-effort: a failed list, metadata
> read or delete never fails the action that carried it. Known bound — the last temp file written
> before an app goes idle lingers until the next temp write.

---

## Core Operators

### Storage Operations

---

## US-AUTOMATIONS-ACTIONS-FILE-UPLOAD: Upload Action

**As a** developer,
**I want to** configure a file upload action,
**so that** automations can store files from previous step outputs, URLs, or base64 data.

### Configuration

```yaml
automations:
  - name: archive-generated-report
    trigger:
      type: manual
    actions:
      - name: storeReport
        type: file
        operator: upload
        props:
          source: '{{generateReport.result.key}}'
          path: 'documents/reports/{{currentDateTime}}/export.csv'
          contentType: 'text/csv'
```

A URL source that needs credentials — a messaging API serving a message's attachment only to its API key — takes `headers`, whose values read template variables and `$env` secrets (DEC-322). They go with the download only: not to another origin a redirect points to. Every header value is treated as a secret, whether it comes from `$env`, a literal or a template: it never appears in what the step reports, nor in the run detail or the admin run detail. Headers are sent to the source as configured, a plain `http://` URL included; use `https://`.

```yaml
- name: storeAttachment
  type: file
  operator: upload
  props:
    source: 'https://api.messaging.example/v1/messages/{{trigger.data.message_id}}/attachments/{{trigger.data.attachment_id}}'
    headers: { X-API-KEY: $env.MESSAGING_API_KEY }
    path: 'messages/attachments/{{trigger.data.attachment_id}}'
```

`bucket` stores the file in a bucket rather than as a temporary artifact in none (DEC-422). It is what an automation mirroring an inbound attachment needs: an attachment column only accepts a key of its own bucket, so a file stored in none cannot be written into it. The bucket is a literal name the app declares — never a template, so a run's input never chooses where a file lands — and an unknown name refuses the app at start. The step is not held to the bucket's `upload` roles — those govern callers of the HTTP routes, and the step is configuration the operator wrote — and no record step has to follow it. A file stored this way records the automation that stored it; with `path`, a key that already holds a file the automation did not store is refused, and that file is kept.

```yaml
- name: storeFile
  type: file
  operator: upload
  props:
    source: '{{trigger.data.attachment_url}}'
    headers: { X-API-KEY: $env.MESSAGING_API_KEY }
    bucket: message-attachments
- name: attachToMessage
  type: record
  operator: update
  props:
    table: messages
    filter:
      {
        conditions:
          [{ field: provider_id, operator: equals, value: '{{trigger.data.message_id}}' }],
      }
    data: { attachment: '{{steps.storeFile.key}}' }
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-001          | Upload from base64 data with auto-detected contentType                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-002          | Upload from URL source to storage path                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-003          | Upload from previous step result key                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-004          | Upload to temp storage when no path specified                                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-005          | Upload from a URL that needs credentials, sending the declared headers with `$env` secrets                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-2 | User can store an attachment from a service that needs credentials                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-006          | Redact every header value, inline or templated, from the run detail and the admin run detail                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-3 | User can store a download whose credentials never reach the run record                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-007          | Upload into a named bucket, so a record step can attach the file to a column bound to that bucket and its link serves it                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-008          | Refuse to start an app whose upload step names a bucket the app does not declare                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-009          | Refuse to overwrite a person's upload when the step names a bucket and a path, keeping the file there                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-010          | Store into a named bucket with no record step, whatever the bucket's upload roles say about the caller who triggered the run                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-4 | User can mirror an inbound attachment into the bucket of the column it is attached to                                                                                                                                                                                                                    | ⏳     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-011          | A run someone started by hand stores no copy of a file in a table field's bucket when its `source` names the file by key, and answers `Resource not found` exactly as for a key nothing holds, as a copy does; nothing is stored                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-5 | A staff member who starts the desk by hand stores no copy of a file a table field stores                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-012          | A run someone started by hand that uploads at a `path` a file already holds fails with `Resource not found`, whichever bucket holds that file and whoever wrote it, and nothing is written; an admin who started it reads why                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-6 | A member uploads by hand, and a taken path tells her nothing about the file there                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-013          | A run someone started by hand writes over a stored file only when that very run wrote it: a file an earlier run of the same automation wrote, the starter's own earlier run included, fails with `Resource not found` and keeps its bytes; an admin who started it, and a run nobody started, replace it | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-014          | A run someone started by hand that uploads at a `path` with no `bucket` writes over no stored file it did not write (a file no bucket holds included) and fails with `Resource not found`; nothing is written, and an admin who started it replaces the file                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-7 | A member uploads by hand over no file her run did not write                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-015          | A run someone started by hand that uploads a stored file by its key into no bucket, at a `path` or at a temporary key, owns the copy it wrote: a later step of the same run may replace, move or delete it, as it may a file it uploaded from a `data:` URI or a URL                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-REGRESSION-8 | A member hands a stored file over by hand and tidies the copy in the same run                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-016          | An upload whose source is a stored key the app holds no catalogue row for, and that holds more than 100 MiB, is refused: the step answers an error naming the file and the limit, and nothing is written at the destination                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-UPLOAD-017          | A calendar file uploaded into a bucket that takes calendar files only is stored as `text/calendar`, whether its type comes from `contentType`, from its `data:` URI, or from the invite a previous step built                                                                                            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/upload.ts`
- **Port**: `StorageService.upload()`

---

## US-AUTOMATIONS-ACTIONS-FILE-DOWNLOAD: Download Action

**As a** developer,
**I want to** configure a file download action,
**so that** automations can retrieve stored files for processing in subsequent steps.

### Configuration

```yaml
automations:
  - name: process-uploaded-document
    trigger:
      type: record
      table: documents
      events: [create]
    actions:
      - name: fetchDocument
        type: file
        operator: download
        props:
          key: '{{trigger.data.fileKey}}'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-001          | Download by key returns metadata and stores content in temp key                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-002          | Download nonexistent key returns error                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-003          | Download result usable as source in subsequent file action                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-004          | A run someone started by hand downloads no file stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-005          | A run someone started by hand downloads no file from a bucket whose `download` roles leave its starter out, and fails with `Resource not found` exactly as for a key nothing holds there; an admin who starts it downloads the file, and a run nobody started reads it                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-006          | A run someone started by hand downloads a file by a key an earlier step of the same run read from a record its starter may read; the same flow on a record she may not read fails at the read with `Resource not found`, and a key she types for another record's file is refused exactly as a key nothing holds | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-007          | A run someone started by hand reads and lists only the temporary files it wrote itself: a temporary copy another run made answers `Resource not found` exactly as a key nothing holds, while the copies her own run makes stay readable and listed; an admin starter and a run nobody started read them all      | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-008          | A run someone started by hand hands its temporary files to an automation it calls: the called run reads the copy its caller staged, and after a synchronous call the caller reads the copy the called run staged; that copy stays out of reach of any other run she starts                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-REGRESSION-2 | A staff member who starts the desk by hand fetches no payslip from a bucket only an admin may download                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-DOWNLOAD-REGRESSION-3 | A staff member who starts the self-service desk by hand fetches her own contract through her record, and no one else's                                                                                                                                                                                           | ✅     |

### Temporary files across a call (`-008`)

A run someone starts by hand reads a temporary file (a copy a download staged, an export, an archive) only when an earlier step of the same run wrote it. A chain she starts acts as her at every depth, so the files her own chain wrote are hers at every depth too: a run started by `automation/call` begins with the temporary files its caller holds at the call, and when the call is `mode: sync` the files the called run writes join the caller's when it returns. A key typed by hand, taken from a trigger's data, or written by another run still answers `Resource not found`, exactly as a key nothing holds. With `mode: async` the caller does not wait, so nothing comes back.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/download.ts`
- **Port**: `StorageService.download()`
- **Temporary files across a call (`-008`)**: the caller's written-files ledger goes into the called run, and the called run's entries are merged back after a synchronous call, in `src/application/use-cases/automations/run/automation-call-invoker.ts` (the ledger is `action-handlers/run-written-files.ts`, read by `starter-file-gate.ts`). Decision: DEC-1242.

---

## US-AUTOMATIONS-ACTIONS-FILE-DELETE: Delete Action

**As a** developer,
**I want to** configure a file delete action,
**so that** automations can clean up files from storage.

### Configuration

```yaml
automations:
  - name: cleanup-replaced-file
    trigger:
      type: record
      table: documents
      events: [update]
    actions:
      - name: cleanup
        type: file
        operator: delete
        props:
          key: '{{trigger.data.oldFileKey}}'
```

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Status |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-DELETE-001          | Delete by key removes file and metadata                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-DELETE-002          | Delete nonexistent key returns error (respects continueOnError)                                                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-DELETE-003          | A run someone started by hand deletes no file stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds; a file in a bucket no field uses is deleted, and a run nobody started deletes either                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-DELETE-004          | A run someone started by hand deletes a file only when the run wrote it, or when its starter may delete it through the files API (the bucket's `delete` permission, and when the bucket declares none, only the file's uploader or an admin): a key the run read from a record she may read, a file in a bucket she may download but not delete, and a file no bucket holds fail alike with `Resource not found`, and nothing is deleted; a run nobody started and an admin who started it delete any of them | ✅     |
| APP-AUTOMATION-ACTION-FILE-DELETE-REGRESSION-2 | A member deletes by hand only what her run wrote or what the files API lets her delete                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-DELETE-005          | A run someone started by hand deletes a file it wrote in no bucket (a CSV it generated or a download it staged), while a later run that did not write it answers `Resource not found` and the file stays                                                                                                                                                                                                                                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/delete.ts`
- **Port**: `StorageService.delete()`

---

## US-AUTOMATIONS-ACTIONS-FILE-COPY: Copy Action

**As a** developer,
**I want to** configure a file copy action,
**so that** automations can duplicate files to new storage paths.

### Configuration

```yaml
automations:
  - name: backup-uploaded-file
    trigger:
      type: record
      table: documents
      events: [create]
    actions:
      - name: backupFile
        type: file
        operator: copy
        props:
          sourceKey: '{{trigger.data.fileKey}}'
          destinationKey: 'backups/{{currentDateTime}}/{{trigger.data.filename}}'
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                       | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-COPY-001          | Copy creates duplicate at destination key                                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-002          | Copy preserves original at source key                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-003          | Copy to existing key overwrites destination                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-004          | A copy of a file held in a bucket belongs to that bucket too, so a later step that reads the bucket (`ai/transcribe` with `bucket`, or the bucket's file API) finds the copy                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-005          | A run someone started by hand copies no file stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds; nothing is written                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION-2 | An archived recording is transcribed from its bucket                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-006          | A run someone started by hand copies onto no key that already holds a file the run did not write, in the source's bucket or any other, and answers `Resource not found`; the file at that key is unchanged, and an admin who started it copies as a run nobody started does     | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-REGRESSION-3 | A member copies files by hand, and never onto a file her run did not write                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-007          | A run someone started by hand copies onto no other spelling of a stored key (its Unicode NFC form, or its letter case where the store folds it) and answers `Resource not found`, naming neither key; the stored file is unchanged                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-008          | A run someone started by hand owns the copy it makes of a stored file it may read, by `copy` or by an `upload` whose `source` is its key, so a later step of the same run may move or delete that copy where its starter may not delete the original; the original is unchanged | ✅     |
| APP-AUTOMATION-ACTION-FILE-COPY-009          | A copy over an existing image is served in every size from the copied image: a resized or converted version of the image it replaced is never served again                                                                                                                      | ✅     |

> **A write onto a free key is create-only (unit level).** In a run someone started by hand, a write whose destination key is free is create-only: it fails with `Resource not found` if anything is stored at the key first, and leaves the bytes it finds there. When the key holds the run's own file, the write replaces it. This holds for `copy` and `move` destinations, `generateCsv`, `compress` and `transformImage` destinations, an `upload` at a `path`, a document output's `key` and an `instance/backup` destination, and is held by unit tests of the storage port on the local, database and S3 providers (DEC-654 Amendment C).

> **A copy is the run's own, but it does not attach as new (`APP-BUCKETS-ATTACHMENT-REF-017`).** A `copy`, a `move`, or an `upload` from a stored key writes a key the run owns (`-008`), yet its bytes existed before the run, so a step that writes as nobody — a webhook, a schedule, a record event — may not attach it to a record. A copy of bytes the run itself brought in attaches as the original would.

> **A copy stays in its bucket (`-004`).** A copy or a move carries over the bucket the source is held in; it takes no new prop.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/copy.ts`
- **Port**: `StorageService.download()` + `StorageService.upload()`

---

## US-AUTOMATIONS-ACTIONS-FILE-MOVE: Move Action

**As a** developer,
**I want to** configure a file move action,
**so that** automations can relocate files between storage paths.

### Configuration

```yaml
automations:
  - name: archive-closed-document
    trigger:
      type: record
      table: documents
      events: [update]
    actions:
      - name: archiveFile
        type: file
        operator: move
        props:
          sourceKey: '{{trigger.data.fileKey}}'
          destinationKey: 'archive/{{trigger.data.filename}}'
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                                                                                                                        | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-MOVE-001          | Move relocates to destination and deletes source                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-002          | Move result contains new key                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-003          | Source key no longer exists after move                                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-004          | A moved file keeps the bucket it was held in, so a later step that reads the bucket (`ai/transcribe` with `bucket`, or the bucket's file API) finds it at its new key                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-005          | A run someone started by hand moves no file stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds; the file stays where it was                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-2 | An archived recording is transcribed from its bucket                                                                                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-006          | A run someone started by hand moves onto no key that already holds a file the run did not write, its own source key included, and answers `Resource not found`; neither file is changed or removed, and an admin who started it moves as a run nobody started does                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-3 | A member moves files by hand, and never onto a file her run did not write                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-007          | A run someone started by hand moves a file only when the run wrote it, or when its starter may delete it through the files API: a key the run read from a record she may read and a file in a bucket she may download but not delete answer alike with `Resource not found`, and nothing is copied or removed; a run nobody started and an admin who started it move any of them | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-008          | A move whose `destinationKey` is its `sourceKey` is refused in every run with `file.move destinationKey must differ from sourceKey`, and the file stays where it was, with its bytes                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-009          | After a move, no size or format of the image is served at the key it left (`404`), while its new key serves them                                                                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-MOVE-REGRESSION-4 | A member moves by hand only what she may delete, and no run moves a file onto itself                                                                                                                                                                                                                                                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/move.ts`
- **Port**: `StorageService.download()` + `StorageService.upload()` + `StorageService.delete()`

---

## US-AUTOMATIONS-ACTIONS-FILE-LIST: List Action

**As a** developer,
**I want to** configure a file list action,
**so that** automations can enumerate files in a storage directory.

### Configuration

```yaml
automations:
  - name: audit-export-bucket
    trigger:
      type: manual
    actions:
      - name: listExports
        type: file
        operator: list
        props:
          prefix: 'exports/2025/'
          limit: 100
```

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                        | Status |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-LIST-001          | List by prefix returns matching file metadata array                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-002          | List with limit restricts result count                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-003          | List empty prefix returns empty array                                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-004          | A run someone started by hand lists no key stored in a table field's bucket unless the run itself wrote it, so a prefix holding only such files lists exactly what a prefix holding nothing lists, and `limit` counts only the keys listed; a run nobody started lists every key | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-REGRESSION-2 | A staff member who starts the desk by hand lists only what her run wrote in a bucket a table field stores into                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-005          | On the database storage provider a prefix is literal: a key is listed only when it starts with the prefix, `_` and `%` included                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-006          | On the database storage provider a run someone started by hand lists every key under a prefix that it may reach, however many keys it may not reach sort before them                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-REGRESSION-3 | On the database storage provider a listing reads its prefix literally, and keys its starter may not reach never cut it short                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-007          | On the database storage provider a run someone started by hand fills its `limit` with the first keys it may reach, in order, however many keys it may not reach sort before them; an admin who started it fills it with the first keys under the prefix                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-008          | On the local storage provider a listing returns the files under a prefix and never a folder, each key exactly as it was stored, as the object stores list them                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-009          | On the local storage provider a run someone started by hand lists the files under a prefix in key order and never a folder                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-LIST-010          | On the local storage provider a listing follows no symbolic link, so a file outside the storage directory is never listed, whoever runs it                                                                                                                                       | ✅     |

> **A listing returns files, on every provider (DEC-685).** A listing returns only the files under the prefix, each under the key it was stored at, never a folder, and walks past every symbolic link without listing it or what it points to (`-008` to `-010`).

> **The S3 provider lists every key under a prefix (unit level).** A hand-started run's listing is filtered over every key under its prefix, never over a window cut before the filter (`-006`). The S3 provider follows the continuation token to the end. No E2E spec can store 100,001 objects, so this is held by a unit test of the S3 adapter's listing: a fake client answering 101 truncated pages, every key of which is returned.

> **A hand-started listing reads what it needs, judged a page at a time (unit level).** In a run someone started by hand, `file/list` reads the store a page at a time, judges each page's keys with one catalog read, and stops at the page where `limit` keys its starter may reach have been found; without `limit` it reads every page, with one catalog read per page. `limit` counts only the keys listed, and a key she may not reach never shortens the result (`-004`, `-006`, `-007`). The read count is held by a unit test: a fake store of five pages whose `limit` is filled on the second page is listed twice and judged with two catalog reads. A listing's pages are gathered into one array as they arrive, never by copying the keys gathered so far: a unit test lists a synthetic store of 200 pages and returns every key in order, on the database and the S3 providers.

> **Every provider pages a listing in linear time, and an empty page is not the last (unit level).** The local provider reads only as far as the page it answers, so a listing read to its end reads each entry a bounded number of times. The S3 provider follows the store's continuation token past an empty page, and fails rather than reading forever when the store repeats that token. Held by unit tests: a local tree of 2,000 keys listed in pages of 100 returns every key in key order while reading each directory a bounded number of times (key order puts `a-c` before `a/b`, as a string compare does); a fake S3 store answering an empty truncated page, then a page of keys, returns those keys. (DEC-654 Amendment C.)

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/list.ts`
- **Port**: `StorageService.list()`

---

### Metadata & Access

---

## US-AUTOMATIONS-ACTIONS-FILE-GETMETADATA: Get Metadata Action

**As a** developer,
**I want to** configure a file getMetadata action,
**so that** automations can inspect file properties without downloading content.

### Configuration

```yaml
automations:
  - name: inspect-uploaded-file
    trigger:
      type: record
      table: documents
      events: [create]
    actions:
      - name: checkFile
        type: file
        operator: getMetadata
        props:
          key: '{{trigger.data.fileKey}}'
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                             | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-GETMETADATA-001 | Returns file info without downloading content                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-GETMETADATA-002 | Nonexistent key returns error                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-GETMETADATA-003 | A run someone started by hand reads no size or type of a file stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/get-metadata.ts`
- **Port**: `StorageService.getMetadata()`

---

## US-AUTOMATIONS-ACTIONS-FILE-SIGNURL: Sign URL Action

**As a** developer,
**I want to** configure a file signUrl action,
**so that** automations can generate time-limited file access URLs for sharing.

### Configuration

```yaml
automations:
  - name: share-generated-report
    trigger:
      type: manual
    actions:
      - name: createShareLink
        type: file
        operator: signUrl
        props:
          key: '{{generateReport.result.key}}'
          expiresIn: 86400
          operation: download
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                              | Status |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-001          | Generates time-limited download URL                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-002          | Respects custom expiresIn                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-003          | Upload operation generates upload-capable URL                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-004          | An upload URL writes a catalogued object into the system bucket, attributed to nobody                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-005          | Minting an upload URL for a key that already holds an object is refused                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-006          | A second upload through a URL whose key has since been written is refused and keeps the first file                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-007          | An upload through the URL obeys the bound content type and the file size limit                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-008          | An upload URL works on the database storage provider too                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-009          | A download URL works on the local storage provider, and the link serves the stored file                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-010          | A download URL works on the database storage provider, and the link serves the stored file                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-011          | A download URL whose path, expiry or token is altered is refused and serves nothing                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-012          | A download URL is refused once its lifetime has passed                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-013          | A run someone started by hand signs no download link to a file stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-REGRESSION-2 | A supplier drops files through automation upload links and every upload rule holds (regression)                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-014          | A run someone started by hand that asks for an upload link to a key a file already holds answers `Resource not found` and no link; an admin who started it reads why                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-SIGNURL-REGRESSION-3 | A member asks for upload links by hand, and a taken key tells her nothing about the file there                                                                                         | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/sign-url.ts`
- **Download URLs are Sovrium's own signed links (DEC-372, `-009` … `-012`).** The link is minted on the app's `/api/buckets/<bucket>/signed` route and verified when followed, so it works on every provider and is refused once altered or expired.
- **Upload URLs are Sovrium's own signed uploads (DEC-305, `-004` … `-008`).** The upload URL is minted on Sovrium's own signed-upload road (`PUT /api/buckets/system/signed`), the one `POST /api/buckets/system/sign` hands out, so every rule of that road applies on every provider: a stored key is refused at mint (`-005`, as `output.error`, no URL) and again at `PUT` (`-006`, 409), the bound type and the size cap hold (`-007`), and the object is catalogued in the `system` bucket with no uploader (`-004`), so an admin reaches it through the bucket and every `file:*` action reaches it by key.

---

### Generation (Enhanced)

---

## US-AUTOMATIONS-ACTIONS-FILE-GENERATE-CSV: Generate CSV Action

**As a** developer,
**I want to** configure a file generateCsv action,
**so that** automations can create CSV files from structured data with configurable column mapping.

### Configuration

```yaml
automations:
  - name: export-users-csv
    trigger:
      type: manual
    actions:
      - name: exportReport
        type: file
        operator: generateCsv
        props:
          data: '{{fetchRecords.result}}'
          columns:
            - field: name
              header: Name
            - field: email
              header: Email Address
          filename: 'users-export-{{currentDateTime}}.csv'
          destination: 'documents/exports/users/latest.csv'
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                              | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-001 | File generateCsv creates CSV from data array with configurable column mapping                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-002 | GenerateCsv with destination stores file at specified storage key                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-003 | GenerateCsv without destination uses temp storage with auto-cleanup                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-004 | GenerateCsv result contains key, filename, contentType, size                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-005 | GenerateCsv with delimiter and includeHeaders=false                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-006 | GenerateCsv result key is usable as source in subsequent action                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-014 | A value containing the configured delimiter is quoted on disk, not split                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-015 | Delimiter-bearing output round-trips: parseCsv reads back the original value                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-GENERATECSV-016 | A run someone started by hand writes its CSV over no file the run did not write (a file catalogued in a bucket, or one no bucket holds) and answers `Resource not found`; the file there is unchanged, and an admin who started it writes as a run nobody started does | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/generate-csv.ts`

---

## Parsing, Images, Archives and Audio

---

## US-AUTOMATIONS-ACTIONS-FILE-PARSECSV: Parse CSV Action

**As a** developer,
**I want to** configure a file parseCsv action,
**so that** automations can import CSV data into structured records.

### Configuration

```yaml
automations:
  - name: import-contacts-csv
    trigger:
      type: record
      table: imports
      events: [create]
    actions:
      - name: importContacts
        type: file
        operator: parseCsv
        props:
          source: '{{trigger.data.fileKey}}'
          columns:
            - key: name
              header: 'Full Name'
            - key: email
              header: 'Email'
          skipRows: 1
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                          | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-001 | Reads CSV from storage key, returns structured data array                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-002 | Custom columns maps CSV columns to object keys                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-003 | skipRows skips header/metadata rows                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-004 | Custom delimiter parses semicolon/tab files                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-005 | Result data usable in subsequent record batchCreate                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-006 | A newline inside a quoted field stays one row (RFC 4180)                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-007 | Quoted whitespace is preserved; unquoted cells still trim                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-008 | A semicolon file whose header contains one stray comma is detected as semicolon-delimited                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-009 | Inline `content` parses with no storage round-trip                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-010 | A `data:` URI source parses with no storage round-trip                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-011 | An `https://` source is fetched over the network, then parsed                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-012 | A windows-1252 export decodes its accented characters                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-013 | skipRows drops preamble lines and still yields header-keyed rows                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSECSV-014 | A run someone started by hand parses no file stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds; no row reaches its output | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/parse-csv.ts`
- **Port**: `StorageService.download()`

---

## US-AUTOMATIONS-ACTIONS-FILE-PARSEXLSX: Parse XLSX Action

**As a** developer,
**I want to** configure a file parseXlsx action,
**so that** automations can import the spreadsheet a business user actually sends —
an `.xlsx` workbook — without asking them to export a CSV first.

The reader supports a closed OOXML subset and says so: a workbook outside that
subset is refused **by name**, and a file that is not even a ZIP container is
refused as such. Neither is silently misparsed into plausible-looking rows,
which is the failure mode that makes a spreadsheet importer untrustworthy.

### Configuration

```yaml
automations:
  - name: import-orders-xlsx
    trigger:
      type: record
      table: imports
      events: [create]
    actions:
      - name: importOrders
        type: file
        operator: parseXlsx
        props:
          source: '{{trigger.data.fileKey}}'
          sheet: Orders
          header: true
          range: 'A1:D500'
          skipRows: 2
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                        | Status |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-001 | Reads a workbook from a storage key, typing each cell as a string, a number or a boolean rather than as text throughout                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-002 | Resolves cells written as inline strings, not only those pointing into the shared-string table                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-003 | A serial carrying a date number format reads as a date, while the same bare serial stays a number                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-004 | A formula cell yields the workbook's cached value: the reader never re-evaluates the formula                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-005 | `sheet` given a name reads that worksheet rather than the first                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-006 | `sheet` given a zero-based integer selects positionally                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-007 | Reports every sheet name in workbook order, so a follow-up action can target one it discovered                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-008 | Refuses a workbook outside the supported OOXML subset by name, instead of misparsing it                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-009 | Refuses a file that is not a ZIP container at all                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-010 | A run someone started by hand reads no workbook stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds; no row reaches its output            | ✅     |
| APP-AUTOMATION-ACTION-FILE-PARSEXLSX-011 | Refuses a workbook whose parts would inflate past the package limits (entry count, total declared size, compression ratio) with an error naming the limit, before inflating anything; the server keeps answering | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/parse-xlsx.ts`
- **Port**: `StorageService.download()`
- **Sibling**: `US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-XLSX` in [document.md](document.md) (the writer this reader round-trips against)

---

## US-AUTOMATIONS-ACTIONS-FILE-EXTRACTTEXT: Extract Text Action

**As a** developer,
**I want to** configure a file extractText action,
**so that** automations can extract readable content from PDF, DOCX, or HTML files.

### Configuration

```yaml
automations:
  - name: index-document-text
    trigger:
      type: record
      table: documents
      events: [create]
    actions:
      - name: extractContent
        type: file
        operator: extractText
        props:
          source: '{{trigger.data.documentKey}}'
          format: plain
```

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                    | Status |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-001 | Extract from PDF returns plain text                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-002 | Markdown format returns structured markdown                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-003 | Result includes wordCount and pageCount                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-004 | Unsupported format returns error                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTTEXT-005 | A run someone started by hand extracts no text from a file stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds or a stored file of a type it cannot read | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/extract-text.ts`
- **Port**: `StorageService.download()`

---

## US-AUTOMATIONS-ACTIONS-FILE-TRANSFORMIMAGE: Transform Image Action

**As a** developer,
**I want to** configure a file transformImage action,
**so that** automations can resize and convert images.

### Configuration

```yaml
automations:
  - name: generate-image-thumbnail
    trigger:
      type: record
      table: photos
      events: [create]
    actions:
      - name: createThumbnail
        type: file
        operator: transformImage
        props:
          source: '{{trigger.data.imageKey}}'
          width: 200
          height: 200
          fit: inside
          format: webp
          quality: 80
          destination: 'photos/thumbnails/{{trigger.data.imageKey}}'
```

`fit` is REQUIRED whenever both `width` and `height` are declared, and accepts
exactly two values:

| Value    | Behaviour                                                                        |
| -------- | -------------------------------------------------------------------------------- |
| `inside` | Scale to fit within the box, preserving the aspect ratio. Output may be smaller. |
| `fill`   | Stretch to the exact box, discarding the aspect ratio. Distorts.                 |

Neither is safe as a default — one silently returns different dimensions than asked
for, the other silently distorts — so the author has to say which they mean. A
single-dimension resize (`width` alone, or `height` alone) is unambiguous and needs no
`fit`.

### Cropping is not offered

There is no `operation: 'crop'`, no `x` / `y` region offset, no `crop` object, and no `fit: cover` /
`contain` / `outside`: the image pipeline exposes no crop primitive.

A config that names one is refused rather than run without cropping. `sovrium validate` answers:

```
Unknown property 'x'
  at automations[0].actions[0].props
  Accepted here: key, source, operation, width, height, fit, outputFormat, format, quality, destination
```

### AVIF is not an output format

`outputFormat` and `format` accept `jpeg`, `png` and `webp`. `avif` is not among them, because it
depends on the platform: `Bun.Image` delegates AVIF to ImageIO on macOS (backend `system`), but
ships no AV1 encoder on Linux (backend `bun`) — which is the backend in the compiled binary and in
the deployment container.

Because these are schema LITERALS rather than an open string, a config naming `avif` is refused
outright by `sovrium validate` and at boot — it is never coerced to something else:

```
Expected "jpeg" | "png" | "webp", got "avif"
  at automations[0].actions[0].props.outputFormat
```

WebP is the conversion default. It encodes on both backends, keeps the alpha channel, and is roughly
25-30% smaller than JPEG at equivalent quality.

### A resize with no format keeps the source format

`operation: 'resize'` naming no `outputFormat` returns the source container unchanged. A default
belongs to `operation: 'convert'`, which is the operation that asked for a different container.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                                                                                                            | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-001 | Resize creates resized image at destination                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-002 | A crop configuration is refused at validation                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-003 | Convert changes image format (png to webp)                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-004 | Quality setting controls output compression                                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-005 | Without destination uses temp storage                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-006 | A two-dimension resize must name its `fit`                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-007 | An `avif` output format is refused at validation                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-008 | A run someone started by hand transforms no picture stored in a table field's bucket when named by key, and answers `Resource not found` exactly as for a key nothing holds; no image is written                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-009 | A run someone started by hand writes its transformed image over no file the run did not write (a file catalogued in a bucket, or one no bucket holds) and answers `Resource not found`; the file there is unchanged, and an admin who started it writes as a run nobody started does | ✅     |
| APP-AUTOMATION-ACTION-FILE-TRANSFORMIMAGE-010 | A resize a code step calls with a `width` given as text fails the step naming `width`, and no thumbnail is written; a numeric `width` from a loop item resizes the image, proportions kept                                                                                           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/transform-image.ts`
- **Port**: `ImageTransformService.resize/crop/convert()` + `StorageService.upload()`

---

## US-AUTOMATIONS-ACTIONS-FILE-COMPRESS: Compress Action

**As a** developer,
**I want to** configure a file compress action,
**so that** automations can bundle multiple files into a ZIP archive.

### Configuration

```yaml
automations:
  - name: bundle-export-archive
    trigger:
      type: manual
    actions:
      - name: bundleExports
        type: file
        operator: compress
        props:
          files: '{{listExports.result.files}}'
          filename: 'export-bundle-{{currentDateTime}}.zip'
          destination: 'documents/archives/latest-bundle.zip'
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                  | Status |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-001 | Creates ZIP from array of storage keys                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-002 | With destination stores ZIP at specified key                                                                                                                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-003 | Without destination uses temp storage                                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-004 | Result includes fileCount                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-005 | Nonexistent source key fails gracefully                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-006 | A run someone started by hand puts no file stored in a table field's bucket into an archive when named by key, and answers `Resource not found` exactly as for a key nothing holds; no archive is written                                                                  | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-007 | A run someone started by hand writes its archive over no file the run did not write (a file catalogued in a bucket, or one no bucket holds) and answers `Resource not found`; the file there is unchanged, and an admin who started it writes as a run nobody started does | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-008 | `files` takes the list of files an earlier step found, up to 1000 files and 100 MiB in total, and archives each of them                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-FILE-COMPRESS-009 | Files that share a name are all kept in the archive: the first keeps its name and the next ones are numbered, `receipt (2).txt`, capital letters making no difference                                                                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/compress.ts`
- **Port**: `StorageService.download()` + `StorageService.upload()`

---

## US-AUTOMATIONS-ACTIONS-FILE-EXTRACTAUDIO: Extract Audio Action

**As a** developer,
**I want to** configure a file extractAudio action that copies the audio track out of a stored video,
**so that** a recorded video call can be transcribed, attached or shared as audio without anyone exporting the track by hand.

### Configuration

```yaml
tables:
  - id: 1
    name: reunions
    fields:
      - { id: 1, name: titre, type: single-line-text }
      - { id: 2, name: video, type: single-attachment }
      - { id: 3, name: audio, type: single-attachment }

automations:
  - name: extraire-audio-reunion
    trigger:
      type: record
      table: reunions
      events: [create]
    actions:
      - name: extraire
        type: file
        operator: extractAudio
        props:
          source: '{{trigger.data.record.video}}'
          destination: 'reunions/audio/{{trigger.data.record.id}}.m4a'
      - name: rattacher
        type: record
        operator: update
        props:
          table: reunions
          data:
            audio: '{{steps.extraire.key}}'
          filter:
            conditions:
              - { field: id, operator: equals, value: '{{trigger.data.record.id}}' }
```

The step output is `{ key, mimeType, extension, size }`. Without `destination` the audio is written under `tmp/automations/` and swept like any other temporary file.

### The output container follows the codec

The extraction is a **remux**: the audio packets are copied into a new container exactly as they were recorded, and nothing is decoded or re-encoded. A remux cannot change the codec, so there is no `format` to choose, and the codec decides the container — whatever container the video came in:

| Source                    | Audio codec    | Output                |
| ------------------------- | -------------- | --------------------- |
| MP4 or QuickTime (`.mov`) | AAC            | `.m4a`, `audio/mp4`   |
| Matroska (`.mkv`)         | AAC            | `.m4a`, `audio/mp4`   |
| Matroska (`.mkv`) or WebM | Opus or Vorbis | `.webm`, `audio/webm` |

AAC in Matroska is what a screen recorder such as OBS Studio writes by default. WebM cannot carry AAC, and a Matroska audio file (`.mka`) is read by neither the common speech endpoints nor the browsers, so the AAC frames move into an `.m4a` with the decoder configuration the Matroska track held (DEC-950).

MP3 and WAV are not offered: either would need an audio encoder in the binary, and Sovrium ships none. A config naming `format` is refused by `sovrium validate` and at boot rather than accepted and ignored. A video with no audio track, or whose audio codec cannot be carried into one of these containers (PCM in a Matroska file, for instance), fails the step with a message saying so, and nothing is written.

### Bounded read

The source is read only up to the file-read limit every `file` operator shares (100 MiB): a larger video is refused from its catalogued size before a byte is downloaded, so a 2 GB upload costs neither the download nor the memory to hold it.

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                                                                                                                                                                         | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-001 | An MP4 video carrying AAC gives an `.m4a` at `destination`: the stored file is an MP4 audio file holding exactly one audio track and no video track, as long as the video within a tenth of a second, and the step output reports its key, `audio/mp4`, `m4a` and its stored size | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-002 | A QuickTime `.mov` whose index follows its media gives an `.m4a` holding exactly one audio track, as long as the video                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-003 | A fragmented MP4, the shape a browser recorder writes, gives an `.m4a` holding exactly one audio track, as long as the video                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-004 | A WebM video carrying Opus gives a `.webm` (`audio/webm`) holding exactly one Opus track and no video track, as long as the video                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-005 | A Matroska `.mkv` video carrying Vorbis gives a `.webm` (`audio/webm`) holding exactly one Vorbis track, as long as the video                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-006 | Without `destination` the audio is written under `tmp/automations/` with the extension of its container                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-007 | A video with no audio track fails the step with an error saying it holds no audio track, and nothing is written                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-008 | A video whose audio codec cannot be carried into an audio container fails the step with an error naming the codec, and nothing is written                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-009 | A `format` prop is refused at validation, naming the property and listing `source` and `destination` as what is accepted                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-010 | A video whose catalogued size is above the 100 MiB file-read limit fails the step with an error naming that limit before it is downloaded, and nothing is written                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-011 | A run nobody started uploads a recorded call, extracts its audio and attaches it to a record, and the record's attachment serves the audio                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-012 | A run someone started by hand extracts no audio from a video stored in a table field's bucket when named by key, and fails with `Resource not found` exactly as for a key nothing holds; nothing is written                                                                       | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-013 | A run someone started by hand writes its extracted audio over no file the run did not write and fails with `Resource not found`; the file there is unchanged, and an admin who started it writes as a run nobody started does                                                     | ✅     |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-014 | A Matroska `.mkv` video carrying AAC, the default recording of a screen recorder, gives an `.m4a` (`audio/mp4`) holding exactly one AAC track with every frame of the source and its decoder configuration, as long as the video                                                  | ✅     |

### Regression Test

| Spec ID                                            | Description                                                                                        | Spec File                                                     |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| APP-AUTOMATION-ACTION-FILE-EXTRACTAUDIO-REGRESSION | A recorded call's audio is extracted from every container, refused when it cannot be, and attached | `specs/automations/actions/file/extract-audio-action.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/file/extract-audio.ts`
- **Port**: `StorageService.getMetadata()` + `StorageService.download()` + `StorageService.upload()`
- **Consumer**: `ai/transcribe` runs the same remux in-process on a video (US-AUTOMATIONS-ACTIONS-AI-TRANSCRIBE, `-012` to `-018`)

---

## US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP: Temp Storage Cleanup

**As a** developer,
**I want to** have automation temp files swept once they age out,
**so that** file actions without a `destination` do not fill my disk forever.

### Why this exists

Every file action that omits `destination` writes to `tmp/automations/` (`TEMP_STORAGE_PREFIX`,
`action-handlers/file/support.ts`). `upload` (UPLOAD-004), `compress` (COMPRESS-003) and the
generators do this by default.

`STORAGE_PROVIDER` defaults to the local filesystem, which has no lifecycle rules, so the engine
reclaims these files itself. An S3 operator can also express this as a bucket lifecycle policy.

### Trigger model

The sweep is **opportunistic, fired by the next temp-storage write** — not a
background timer.

| Option                    | Verdict    | Reason                                                                                                                                                                               |
| ------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Background interval/timer | Rejected   | Burns wakeups in every app process, including those that never touch file actions — against the performance-first posture of ADR-023. Also duplicates across multi-instance deploys. |
| On boot only              | Rejected   | Sweeps once per process start. Production apps run for weeks; temp files accumulate for the whole uptime.                                                                            |
| **On temp write**         | **Chosen** | Self-limiting (an app that never writes temp files does zero work), naturally rate-limited by usage, idempotent under concurrency, and needs no new lifecycle to manage.             |

**Known limit, stated rather than hidden**: an app that writes one temp file
and then never writes another keeps that file indefinitely. The leak is
bounded by "files written since the last temp write", not unbounded, which is
the property that matters. Operators who need a hard guarantee should use a
storage-side lifecycle rule and set `STORAGE_TEMP_CLEANUP_AFTER=0`.

`STORAGE_TEMP_CLEANUP_AFTER` is an **age threshold (TTL)**, not an interval. The sweep uses three methods of `StorageService`: `list(prefix)`, `getMetadata(key).lastModified` and `delete(key)`.

### Configuration

```yaml
# No app-schema surface. Operator-controlled via environment only:
#   STORAGE_TEMP_CLEANUP_AFTER=86400000   # default — sweep files older than 24h
#   STORAGE_TEMP_CLEANUP_AFTER=0          # disable (delegating to S3 lifecycle rules)
automations:
  - name: build-temp-report
    trigger:
      type: manual
    actions:
      - name: buildReport
        type: file
        operator: generateCsv
        props:
          data: '{{fetchRows.result.records}}'
          # no `destination` → lands in tmp/automations/, swept once it ages out
```

### Acceptance Criteria

| Spec ID                                     | Criterion                                                                                                                   | Status |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-001 | A temp file older than `STORAGE_TEMP_CLEANUP_AFTER` is removed by the next temp write, while that write's own file survives | ✅     |
| APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-002 | The sweep never removes files outside `tmp/automations/`, regardless of age                                                 | ✅     |
| APP-AUTOMATION-ACTION-FILE-TEMP-CLEANUP-003 | `STORAGE_TEMP_CLEANUP_AFTER=0` disables sweeping entirely                                                                   | ✅     |

### Implementation References

- **Temp prefix**: `src/domain/models/app/automations/actions/file/shared.ts` (`TEMP_STORAGE_PREFIX`)
- **Temp key minting**: `src/application/use-cases/automations/action-handlers/file/support.ts`
- **Port**: `StorageService.list()` + `StorageService.getMetadata()` + `StorageService.delete()`
- **Sweep**: `src/application/use-cases/buckets/sweep-temp-storage.ts`

---

## Decision References

- **DEC-007**: Storage infrastructure credentials via environment variables (WHERE files are stored)
- **DEC-015**: Bucket definitions as app schema configuration (HOW files are organized)
- **DEC-018**: Decentralized permissions via shared `PermissionValueSchema`
- **Storage key default**: File results pass storage keys between automation steps
- **Temp storage prefix**: `tmp/automations/`, swept opportunistically on the next temp write once a file ages past `STORAGE_TEMP_CLEANUP_AFTER` (US-AUTOMATIONS-ACTIONS-FILE-TEMP-CLEANUP)
