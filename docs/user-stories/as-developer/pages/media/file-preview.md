# File Preview

> **Feature Area**: Pages - Media Components
> **Schema**: `src/domain/models/app/pages/components/component-types/content/file-preview.ts`
> **E2E Specs**: `specs/pages/media/file-preview.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A `file-preview` names its file by an attachment `field` of the bound record or by a fixed `{ bucket, key }`, never both. PDFs open in the browser viewer, images inline with zoom, other files as a download card.

---

## US-PAGES-MEDIA-FILE-PREVIEW: File Preview

**As a** developer whose records carry documents,
**I want to** show a stored PDF or image inline on a record page, through an address signed for the reader,
**so that** a reader reads the invoice without downloading it, and a reader without access sees nothing.

### Configuration

```yaml
pages:
  - name: invoice
    path: /invoices/:id
    components:
      - type: file-preview
        field: invoice
        fit: contain
        toolbar: [download, open]
      - type: file-preview
        file: { bucket: policies, key: handbook/2026.pdf }
```

### Sound and video

An `audio/*` attachment is drawn as the browser's own audio player and a
`video/*` one as its video player, on the same signed address as the image and
the PDF viewer, with the toolbar's download still offered.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                       | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-FILE-PREVIEW-001 | Show a record’s PDF attachment in a stage named by the file, through a signed address                                                                                                           | ✅     |
| APP-PAGES-FILE-PREVIEW-002 | Draw an image attachment inline with its alternative text from a field and a zoom control                                                                                                       | ✅     |
| APP-PAGES-FILE-PREVIEW-003 | Preview a fixed file of a bucket named by its key                                                                                                                                               | ✅     |
| APP-PAGES-FILE-PREVIEW-004 | Draw no preview and leak no file address to a reader who may not read the record                                                                                                                | ✅     |
| APP-PAGES-FILE-PREVIEW-005 | Refuse a preview that names both an attachment field and a fixed file                                                                                                                           | ✅     |
| APP-PAGES-FILE-PREVIEW-006 | Draw an audio attachment as a native player reading the signed address, and still offer the download                                                                                            | ✅     |
| APP-PAGES-FILE-PREVIEW-007 | Draw a video attachment as a native player reading the signed address, and still offer the download                                                                                             | ✅     |
| APP-PAGES-FILE-PREVIEW-008 | Play an audio file a hosted form stored without a storage key, from the url it was filed under                                                                                                  | ✅     |
| APP-PAGES-FILE-PREVIEW-009 | Name the preview and its faces with shadcn/ui's parts: a PDF in a bordered frame, an image as an image, and a file the browser cannot show as an outlined item offering its download            | ✅     |
| APP-PAGES-FILE-PREVIEW-010 | Frame a private PDF on an address signed for display, which this origin alone may frame and which still runs nothing                                                                            | ✅     |
| APP-PAGES-FILE-PREVIEW-011 | Keep every download link of a framed PDF an attachment that no page may frame                                                                                                                   | ✅     |
| APP-PAGES-FILE-PREVIEW-012 | Refuse a download address given the display claim by hand, since the claim is bound into the signature                                                                                          | ✅     |
| APP-PAGES-FILE-PREVIEW-013 | Never serve in place or framable a file whose stored type is not a PDF, even when its record calls it one                                                                                       | ✅     |
| APP-PAGES-FILE-PREVIEW-014 | Each toolbar tool draws its icon, hidden from assistive technology, before its word; Download, Open and Zoom are named by their word, and Rotate is one switch named « Rotate », announced once | ✅     |
| APP-PAGES-FILE-PREVIEW-015 | A class on the `toolbar` part can hide the words, leaving icon tools a screen reader still names by their words                                                                                 | ✅     |
| APP-PAGES-FILE-PREVIEW-016 | Rotate is reached by Tab with a visible keyboard mark on its tool, and Space turns it on and turns the image                                                                                    | ✅     |
| APP-PAGES-FILE-PREVIEW-017 | Draw every file of an attachment column that names no bucket, inline with its Download, as for a column that names one; a reader who may not read the record gets neither preview nor name      | ✅     |
| APP-PAGES-FILE-PREVIEW-018 | Draw each file of a several-file column inside a container that reads another record than the page's, on SQLite as on PostgreSQL; a reader who may not read that record gets none of them       | ✅     |

> **Rotate is one switch (DEC-1841 Amendment 1).** A native checkbox with the switch role, hidden visually and named by the label drawn as the tool, which draws the keyboard mark while the switch has focus. Space turns it; it is announced once.

> **An icon per tool (DEC-1841).** Each tool draws its icon before its word (download, external link, zoom in, rotate), the icon hidden from assistive technology, the word in an element of its own and still the tool's name. Whether a brand shows icon buttons is reached by a class on the `toolbar` part (`[&_[data-slot=button]_span]:sr-only`).

### A private PDF is framed, its download is not

The PDF stage frames its file on an address signed for DISPLAY: the claim is part of what the signature covers, so it cannot be added to a download link by hand (`-012`). That address answers `inline`, may be framed by this origin's own pages and by no other, and keeps the blocking `default-src 'none'` and `nosniff` (`-010`). Every download, open and plain link of the same file answers as a file to save that no page may frame (`-011`). Only a PDF earns a display address: the type is read from the stored object, never from what the record says about it, so an SVG filed as a PDF is never served in place (`-013`). A reader the record refuses gets no preview and no address (`-004`).

### Every file the record holds is drawn (DEC-2152)

A column that names no bucket keeps its files in the built-in one, whoever writes the record (DEC-2152, point 5). The preview is a reader of the record like any other, so it looks there too (`-017`). A preview also draws each file of a several-file column wherever its record is read from: on the page's own record, or in a container that reads another one (`-018`). Who may see a file follows the record read: it decides, and a file it does not give is neither drawn nor named.

### On the shadcn/ui anatomy

Reference: shadcn/ui Item (the download face) and shadcn/ui Button (its download control)

The preview's root is named `file-preview` on `data-slot`, beside `data-component-type` (`-009`). Each file keeps its stage, a region named by the file, with its toolbar and its plain link. What the stage draws depends on the file:

- **a PDF** opens in the browser's viewer inside `file-preview-frame`, a frame with rounded-lg corners and a border;
- **an image** is drawn as the `image` type draws one, `data-slot="image"`, keeping its alternative text and its zoom and rotate controls;
- **sound and video** keep the browser's own players (`-006`, `-007`);
- **any other file** is drawn as shadcn/ui's Item at its outline variant (`data-slot="item"`, `data-variant="outline"`): a file icon in `item-media` at its icon variant, the file's name as `item-title` and its type as `item-description` inside `item-content`, and in `item-actions` a "Download" control drawn as shadcn/ui's Button at its outline variant and small size (`data-slot="button"`), reading the same signed address as every other face. Its size joins the description where the stored file records one.

The item uses the item recipe the display types draw with.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/content/file-preview.ts`
- **E2E Spec**: `specs/pages/media/file-preview.spec.ts`

## Regression Tests

| Spec ID                                   | Workflow                                                                | Status |
| ----------------------------------------- | ----------------------------------------------------------------------- | ------ |
| `APP-PAGES-FILE-PREVIEW-REGRESSION`       | An accountant reads an invoice and its delivery note on the record page | `[x]`  |
| `APP-PAGES-FILE-PREVIEW-MEDIA-REGRESSION` | A voice memo and a clip play on their record pages                      | `[x]`  |

---

## Coverage Summary

| User Story                  | Title        | Spec Count        | Status   |
| --------------------------- | ------------ | ----------------- | -------- |
| US-PAGES-MEDIA-FILE-PREVIEW | File Preview | 18 + 2 regression | Complete |
