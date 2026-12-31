# Signature Pad

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/signature-pad.ts`, `src/domain/models/app/tables/fields/field-types/media/signature-field.ts`
> **API Routes**: `POST /api/tables/:tableId/records/:recordId/signatures/:field`
> **E2E Specs**: `specs/pages/form-controls/signature-pad.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

A `signature-pad` writes a `signature` field: the image in a bucket, the signer, the instant, the method and the statement. A signed field is written once; an update that would change it is refused, on every road a record is written by. Its image must be a file the signer uploaded into the field's bucket, and the instant it was signed is the server's.

---

## US-PAGES-FORM-CONTROLS-SIGNATURE-PAD: Signature Pad

**As a** developer whose app needs a client to sign,
**I want to** let a reader sign a statement by drawing or typing their name, and store that signature once with the statement as it read,
**so that** an approval carries who signed, when, how and to what — and cannot be quietly changed afterwards.

### Configuration

```yaml
pages:
  - name: approve
    path: /quotes/:id/approve
    components:
      - type: signature-pad
        field: client_signature
        statement: I approve the quote of $record.total for $record.client.
        height: 160
        allowTyped: true
```

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                                                                                                    | Status |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SIGNATURE-001 | Store a drawn signature with its image, signer, instant and the statement as it read                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-SIGNATURE-002 | Accept a typed full name as the signature for a reader who cannot draw                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-SIGNATURE-003 | Show a signed field as its reading and draw no well                                                                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-SIGNATURE-004 | Refuse an update that would change a signature already stored                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SIGNATURE-005 | Erase the signer’s name and image from her signatures when her account is erased, and keep what she agreed to                                                                                                                                                                                                                | ✅     |
| APP-PAGES-SIGNATURE-006 | Name the pad, its statement, its well and its actions as parts; draw the actions together at the end with Sign as the one primary button; draw a signed field as one outlined item                                                                                                                                           | ✅     |
| APP-PAGES-SIGNATURE-007 | Keep a signature image only where the server stored it, in the field's bucket; a client naming any image (one nobody uploaded, another person's, one from another bucket, or her own upload) is refused with one and the same 400 answer naming the field, and nothing is stored                                             | ✅     |
| APP-PAGES-SIGNATURE-008 | Refuse a configuration whose signature field names a bucket the app does not declare, with the message an attachment field gets: the table, the field and the bucket                                                                                                                                                         | ✅     |
| APP-PAGES-SIGNATURE-009 | Stamp a stored signature with the server's time of the write; an instant sent with the request is not stored                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-SIGNATURE-010 | Refuse with a 400 naming the field a signature that lacks its image, its signer's name, its statement or its method, or carries one of the wrong kind, and store nothing                                                                                                                                                     | ✅     |
| APP-PAGES-SIGNATURE-011 | When several first signatures of the same field arrive at once, store exactly one and refuse the others as a change to a stored signature                                                                                                                                                                                    | ✅     |
| APP-PAGES-SIGNATURE-012 | Purging a signed record removes its signature image from the field's bucket, unless another record's signature still names that image                                                                                                                                                                                        | ✅     |
| APP-PAGES-SIGNATURE-013 | Signing from a pad posts the drawing and the page it was shown on to the field's signing route; the stored value is version 2, authored by the server, with the statement the page showed and the signer's account as identity                                                                                               | ✅     |
| APP-PAGES-SIGNATURE-014 | A signature whose statement digest matches no pad of the named page bound to the field is refused with 409 `STATEMENT_CHANGED`, and nothing is stored                                                                                                                                                                        | ✅     |
| APP-PAGES-SIGNATURE-015 | The signing route answers 404, and stores nothing, to a caller who may not write the field, and for a field a signing flow owns                                                                                                                                                                                              | ✅     |
| APP-PAGES-SIGNATURE-016 | A create, update, batch or upsert of the records API that carries a value for a `signature` field is refused with 400 naming the field, even when the field is empty                                                                                                                                                         | ✅     |
| APP-PAGES-SIGNATURE-017 | A client write to a field a signing flow names as `output` (signed document, proof file, status) is refused with 400 naming the field, whatever the caller's permissions                                                                                                                                                     | ✅     |
| APP-PAGES-SIGNATURE-018 | A signature stored before version 2 is read back with `provenance: client-asserted` and is never rewritten                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-SIGNATURE-019 | A signature written by `sovrium seed` is stored with identity `imported` and no evidence id                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-SIGNATURE-020 | An instant the client sends with a signature through the field's signing route is ignored: the stored `signedAt` and the evidence are the server clock                                                                                                                                                                       | ✅     |
| APP-PAGES-SIGNATURE-021 | A keyboard reader signs through "Type your name instead", reached once with Tab; the drawing well is a pointer surface that never takes the focus, keeps its name and is described as reachable from the keyboard through the typed alternative                                                                              | ✅     |
| APP-PAGES-SIGNATURE-022 | The drawing well is described by the visible "Type your name instead" button itself, so every screen reader reads the keyboard path from the control a reader can press                                                                                                                                                      | ✅     |
| APP-PAGES-SIGNATURE-023 | A signature that is not stored leaves no drawing behind, a second one or one that lost to another                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-SIGNATURE-024 | A signature naming a page its signer may not open is answered as one naming a page the app does not declare, and nothing is stored, while who may open that page signs from it                                                                                                                                               | ✅     |
| APP-PAGES-SIGNATURE-025 | A pad shown for some records only, by its own `visibility.record`, by that of the section around it or by that of the button opening its dialog, is signed on those records; on another, and on one that changed after she opened the page, the answer is `409 STATEMENT_CHANGED`, and no signature and no drawing is stored | ✅     |
| APP-PAGES-SIGNATURE-026 | A pad is signed on the records its page binds it to; on a record of another table with a field of the same name, or one the filter, the view or the collection of the page leaves out, the answer is `409 STATEMENT_CHANGED`, and no signature and no drawing is stored                                                      | ✅     |
| APP-PAGES-SIGNATURE-027 | A pad signs the record it is drawn for wherever a page draws one: under the record of the page or of a section, in each row of a list, its later pages and the rows of another record, in a card, a tab, a dialog or a placed template                                                                                       | ✅     |
| APP-PAGES-SIGNATURE-028 | A pad a page draws for no record signs none: in a copy of a repeated block, in the drawer of a table, or on a page bound to nothing, the answer is `409 STATEMENT_CHANGED`, and nothing is stored                                                                                                                            | ✅     |
| APP-PAGES-SIGNATURE-029 | A pad in the rows of another record is signed while the section around it is shown for that other record; once it is not, the answer is `409 STATEMENT_CHANGED`, and nothing is stored                                                                                                                                       | ✅     |
| APP-PAGES-SIGNATURE-030 | A pad shown only where the server can do something (`visibility.runtime`, `visibility.unlessRuntime`) is signed only there; elsewhere the answer is `409 STATEMENT_CHANGED`, and nothing is stored                                                                                                                           | ✅     |
| APP-PAGES-SIGNATURE-031 | The table decides which records are signed from a pad, and by whom: a lock on the signature field refuses the states it lists with its own message, and a row rule on `write` answers 404 to a signer who may not write the record; nothing is stored, and any other record is signed                                        | ✅     |
| APP-PAGES-SIGNATURE-032 | A pad in a section made from records its signer may not read, or shown under a condition on a field she may not read, is offered to who reads them; to any other signer the answer is `409 STATEMENT_CHANGED`, and no signature and no drawing is stored, while the other pads of the page sign                              | ✅     |
| APP-PAGES-SIGNATURE-033 | A pad on the page of a record is offered while that page is served to its signer for that record; once the page answers not found, for a record deleted, left out by its filter or closed to her, the answer is `409 STATEMENT_CHANGED`, and nothing is stored                                                               | ✅     |
| APP-PAGES-SIGNATURE-034 | A statement printing a field its signer may not read is signed as the page shows it to her, that field left blank, and stored as she read it; who may read the field signs the statement that prints it                                                                                                                      | ✅     |
| APP-PAGES-SIGNATURE-035 | A statement other than the one shown to its signer has one answer, `409 STATEMENT_CHANGED`, whatever a field she may not read holds, and no signature and no drawing is stored                                                                                                                                               | ✅     |
| APP-PAGES-SIGNATURE-036 | A statement is signed as its page prints it, whatever the kind of field it prints: a date, a yes or no, a list, a value read on a linked record                                                                                                                                                                              | ✅     |

### On the shadcn/ui anatomy

Reference: shadcn/ui Button, Item

`signature-pad` keeps its group, its well and its buttons, and names its parts (`-006`). The root is `signature-pad`; the statement above the well is `signature-pad-statement`, in the muted foreground; the well is `signature-pad-well`, a dashed box on the page background; it is a pointer surface that never takes the keyboard focus, and the keyboard path is "Type your name instead" (`-021`). The actions are `signature-pad-actions` and sit together at the END of the row: Clear as a ghost button, "Type your name instead" as an outline button and Sign as the default button — the one primary on the pad, disabled until there is a stroke or a typed name. Every action is a shadcn/ui Button (`button`). A signed field is drawn as one outlined Item (`signature-pad-signed`, variant `outline`): a check glyph as its media (`item-media`), "Signed by … on …" as its title (`item-title`) and the statement as its description (`item-description`); it keeps its `status` role.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/form-controls/signature-pad.ts`
- **Schema**: `src/domain/models/app/tables/fields/field-types/media/signature-field.ts`
- **E2E Spec**: `specs/pages/form-controls/signature-pad.spec.ts`

## Regression Tests

| Spec ID                          | Workflow                                              | Status |
| -------------------------------- | ----------------------------------------------------- | ------ |
| `APP-PAGES-SIGNATURE-REGRESSION` | A client signs a quote once, and the signature stands | `[x]`  |

---

## Coverage Summary

| User Story                           | Title         | Spec Count        | Status   |
| ------------------------------------ | ------------- | ----------------- | -------- |
| US-PAGES-FORM-CONTROLS-SIGNATURE-PAD | Signature Pad | 36 + 1 regression | Complete |
