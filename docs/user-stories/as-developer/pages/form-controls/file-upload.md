# File Upload

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/component-types/specialty/file-upload.ts` → `file-upload` type
> **E2E Specs**: `specs/pages/form-controls/`

---

## Overview

The file upload component allows users to attach files through a click-to-browse button or a drag-and-drop zone. It supports restricting accepted file types, limiting the number of files and maximum file size, and connecting to a server-side upload action. The component is configured declaratively and integrates with Sovrium's storage service for file persistence.

### Component Types Covered

| Component   | Schema Type   | Purpose                                                   |
| ----------- | ------------- | --------------------------------------------------------- |
| File Upload | `file-upload` | File selection via button click or drag-and-drop dropzone |

---

## US-PAGES-FORM-CONTROLS-FILE-UPLOAD-001: Basic File Upload Button

**As a** developer,
**I want to** add a file upload button to a page,
**so that** users can select files from their device with configurable type and count restrictions.

### Configuration

```yaml
pages:
  - name: upload
    path: /upload
    components:
      - type: file-upload
        props:
          id: avatar-upload
          aria-label: Upload avatar
        accept: image/*
        maxFiles: 1
        uploadAction: /api/buckets/{bucket}/files
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                              | Status |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-001 | `type: 'file-upload'` renders a clickable upload button                                                                                                                                                                                                                | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-002 | `accept` property restricts file types (e.g. `image/*,.pdf`)                                                                                                                                                                                                           | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-003 | `maxFiles` limits the number of files that can be selected                                                                                                                                                                                                             | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-009 | An upload trigger's `label` written as a `$t:` key resolves in the page's language, while a literal label renders verbatim                                                                                                                                             | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-016 | An upload trigger with no author `id` opens the file chooser when clicked, and the chosen file uploads                                                                                                                                                                 | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-017 | Two upload triggers with no author `id` on one page each open their own chooser and post to their own destination                                                                                                                                                      | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-018 | A `compact: true` upload in a toolbar draws only its trigger, on the toolbar's row, and an upload leaves the row as tall as it was: no file chip and no block under the trigger                                                                                        | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-019 | A `compact: true` upload whose upload fails toasts the file with its `onError` message, and the toast stays with a Retry that sends the same file again; no chip is drawn under the trigger, and the toast leaves once the retry is stored                             | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-020 | Without a drop zone, the browser's file input is hidden from view, keeps its accessible name and is the upload's only tab stop; no browser-drawn file control shows beside the button                                                                                  | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-021 | The upload's button and a polite live status line ("Aucun fichier" on a French page) are worded in the page language, the input names the status line as its description, and the app renames both through `sovrium.fileUpload.button` and `sovrium.fileUpload.noFile` | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-022 | Once a file is picked the status line names it, and once several are picked it counts them ("3 fichiers")                                                                                                                                                              | ✅     |

### The trigger works whether or not the author gave the upload an `id`

Without a drop zone, the visible trigger is a label drawn as an outline button, placed beside the file input rather than around it, so it reaches the input through its `for` attribute. An `id` is optional on every component, and the trigger does not depend on it: the upload names its own input when the author gave it no `id`, and that name is unique on the page, so two such uploads never answer for each other. A drop zone's Browse button opens the input directly.

### The trigger's label (`-009`)

A `file-upload`'s authored label resolves a `$t:` key like any other component's authored copy.

### One picker, in the page's language (`-020` … `-022`)

Without a drop zone, the upload draws the picker attachment fields in forms draw: the native input stays in the page, hidden from view, named and the one keyboard stop, and a polite status line beside the button says what is picked (`fileUpload.noFile`, the file's name, or `fileUpload.fileCount`). Every word is one of the component's `fileUpload.` strings, renamed under `sovrium.fileUpload.<key>`. The drop zone lists its files, and the compact trigger reports by toast.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/file-upload.ts` → `accept`, `maxFiles`, `uploadAction`
- **Label**: `src/presentation/render/registry/interactive-components.ts` → the `'file-upload'` dispatcher
- **`uploadAction` shape**: accepts either a URL string (e.g. `/api/buckets/{bucket}/files`, the common form shown above) or an `Action` discriminated-union object (`auth | crud | automation | filter | navigate`) for richer flows. The string form is the upload destination for direct multipart POSTs to a bucket endpoint; the object form is reserved for cases where the upload should chain into another action (e.g. trigger an automation after success).

---

## US-PAGES-FORM-CONTROLS-FILE-UPLOAD-002: Dropzone File Upload

**As a** developer,
**I want to** enable a drag-and-drop zone for file uploads,
**so that** users can drop files directly onto the page with size validation.

### Configuration

```yaml
pages:
  - name: attachments
    path: /attachments
    components:
      - type: file-upload
        props:
          id: document-upload
          aria-label: Upload documents
        accept: .pdf,.doc,.docx,.xlsx
        dropZone: true
        maxFiles: 5
        maxFileSize: 10485760
        uploadAction: /api/buckets/{bucket}/files
```

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                 | Status |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-004 | `dropZone: true` renders a drag-and-drop area with visual drop indicator                                                                                                                  | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-005 | `maxFileSize` rejects files exceeding the byte limit with an error message                                                                                                                | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-013 | A drop zone is drawn as shadcn/ui's Empty (an upload glyph, "Drop files here", the accepted types and the size limit, and a "Browse files" button), and the native file input never shows | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-014 | A file dragged over the drop zone edges it in the ring colour until it leaves                                                                                                             | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-015 | Each picked file is listed as an outlined item, its file glyph as media and its name as title                                                                                             | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-023 | A drop zone takes one tab stop, its "Browse files" button, which opens the file picker on Enter and on Space; the hidden native input is never focused                                    | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/file-upload.ts` → `dropZone`, `maxFileSize`

---

### On the shadcn/ui anatomy (`-013` … `-015`)

A drop zone is drawn as shadcn/ui's Empty with a dashed edge: an `empty-icon` holding an upload glyph, an `empty-title` reading "Drop files here", an `empty-description` naming the accepted types and the size limit (for `accept: .pdf,.doc` and `maxFileSize: 10485760`, the two types and "10 MB"), and an `empty-content` holding an outline small `button`, "Browse files", that opens the picker. The native `<input type="file">` stays the control a keyboard and a test reach, but is visually hidden: the browser's own button and its "no file chosen" caption, written in the browser's language rather than the page's, never show (`-013`). A file dragged over the zone edges it in the ring colour and lays the muted surface under it until the file leaves or is dropped (`-014`). Each picked file is listed as an `item` in its outline variant and small size, its file glyph the `item-media` and its name the `item-title` (`-015`).

## US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003: Upload Submission Success Effects

**As a** developer,
**I want to** have a picked file actually uploaded to the configured destination and have the result drive `onSuccess` / `onError` effects,
**so that** I can compose a `file-upload` with a sibling file list into a self-refreshing browse-and-upload surface (the bucket file browser, expressed in config).

### Configuration

```yaml
pages:
  - name: files
    path: /files
    components:
      # The upload control — POSTs the picked file as multipart/form-data to
      # `uploadAction`, then fires the onSuccess effects on the 2xx response.
      - type: file-upload
        props:
          id: upload-control
          aria-label: Téléverser un fichier
        dropZone: true
        uploadAction: /api/buckets/uploads/files
        onSuccess:
          type: toast
          variant: success
          message: Fichier ajouté
        onError:
          type: toast
          variant: error
          message: Le téléversement a échoué
      # The sibling file list — a system-source grid over the admin file-list
      # endpoint that the upload refreshes.
      - type: table
        props:
          id: files-grid
        dataSource:
          system:
            endpoint: /api/admin/buckets/uploads/files
            rowsKey: items
            idKey: key
        columns:
          - { field: filename, label: Fichier }
          - { field: mimeType, label: Type }
        emptyMessage: Aucun fichier
```

### Acceptance Criteria

| Spec ID                                                | Criterion                                                                                                                                                                                                                          | Status |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-006                | Picking a file POSTs it as `multipart/form-data` to `uploadAction`; `onSuccess.status` writes a persistent `role="status"` badge                                                                                                   | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-007                | A rejected upload (disallowed MIME type) fires `onError`: the configured failure toast surfaces                                                                                                                                    | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-010                | On an app page, a `file-upload` posting to `/api/account/avatar` sets the signed-in user's own picture, a `fetch` button sending `DELETE` there removes it, and an `avatar` reading `$session.image` follows both without a reload | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-011                | A successful upload shows its `onSuccess` toast, as a `fetch` button's success does                                                                                                                                                | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-012                | A successful upload whose `onSuccess.navigate` quotes `$response.<field>` moves the reader to that address filled from the upload's answer, the stored file's name for instance                                                    | ✅     |
| APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-OUTCOME-REGRESSION | A potter uploads a glaze photo, is told, and lands on the page naming it                                                                                                                                                           | [ ]    |

### An upload answers like a `fetch` button (`-011`, `-012`)

An upload follows the order every page action follows — the toast and `status`, `close`, then `navigate` — with `$response` read from the JSON the upload answered (DEC-534).

### Implementation References

- **E2E Specs**: `specs/pages/form-controls/file-upload/upload-submission-success-effects.spec.ts`
- **Schema**: `src/domain/models/app/pages/components/component-types/specialty/file-upload.ts` → `onSuccess` and `onError`, the shapes a `fetch` action takes, so the same client mechanism runs after a successful upload.
- **Runtime**: on a file pick, the island POSTs the file(s) as `multipart/form-data` (part name `file`, matching the public bucket upload endpoint) to the `uploadAction` URL, then runs `onSuccess` on a 2xx response and `onError` on a refusal or a lost connection.

---

## Regression Tests

| Spec ID                                                 | Workflow                                                                                                 | Status |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-REGRESSION`        | File upload button and dropzone function                                                                 | `[ ]`  |
| `APP-PAGES-FORM-CONTROLS-FILE-UPLOAD-SUBMIT-REGRESSION` | Upload submission + `onSuccess.refetch` refreshes a sibling `dataSource.system` file grid (dual-dialect) | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title                             | Spec Count            | Status   |
| -------------------------------------- | --------------------------------- | --------------------- | -------- |
| US-PAGES-FORM-CONTROLS-FILE-UPLOAD-001 | Basic File Upload                 | 11                    | Complete |
| US-PAGES-FORM-CONTROLS-FILE-UPLOAD-002 | Dropzone File Upload              | 6                     | Complete |
| US-PAGES-FORM-CONTROLS-FILE-UPLOAD-003 | Upload Submission Success Effects | 5                     | Complete |
| **Total**                              |                                   | **22 + 3 regression** |          |
