# Row Template Attachments

> **Feature Area**: Pages - Attachment columns inside a row template
> **Schema**: `src/domain/models/app/pages/components/visibility.ts#VisibilitySchema`, `src/domain/models/app/tables/fields/field-types/media/single-attachment-field.ts`
> **E2E Specs**: `specs/pages/data-components/row-template-attachments.spec.ts`

---

## Overview

A row template fills a row from its record with `$record.<field>`. For an attachment column that token is an address a browser can open, so an `image`, `audio` or `video` child, or a download link, shows the file. It is the address the record read through the API hands back (`signedUrl` on a private bucket, `url` on a public one).

The presence flags match an attachment column whatever it stores — a bare key, a JSON object value or a `tmp/automations/` key (US-PAGES-DATA-COMPONENTS-ROW-VISIBILITY, criterion 006). `-005` is the guard: resolving the token to an address does not move what the gate reads.

No second column holding a hand-built `/api/buckets/<bucket>/files/<key>` path is needed, and the bucket's rules keep governing the file.

**Competitive context**: Airtable's interface designer and Softr bind an attachment field to an image element by the field, never by a URL the author assembles; Notion's database galleries draw the file property directly. None of them ask the author to know where the bytes live.

---

## US-PAGES-DATA-COMPONENTS-ROW-TEMPLATE-ATTACHMENTS: Row template attachments

**As a** developer,
**I want to** use an attachment column of the bound record inside a row template as an address a browser can open, and gate a child on whether the row has a file,
**so that** a list of messages can show each message's image or document without a second column holding a hand-made link.

### Configuration

```yaml
tables:
  - name: messages
    fields:
      - name: sender
        type: single-line-text
      - name: attachment
        type: single-attachment
        bucket: message-attachments
pages:
  - name: inbox
    path: /inbox
    meta:
      lang: fr-FR
      title: Messagerie
      description: Les messages LinkedIn de l'atelier
    components:
      - type: list
        dataSource:
          table: messages
        children:
          - type: text
            content: '$record.sender'
          - type: image
            visibility:
              record:
                field: attachment
                isNotEmpty: true
            props:
              src: '$record.attachment'
              alt: 'Pièce jointe de $record.sender'
          - type: text
            content: 'Sans pièce jointe'
            visibility:
              record:
                field: attachment
                isEmpty: true
```

### The rule

- **`$record.<attachment>` is an address.** On a private bucket it is a fresh signed download link, minted for this render and valid for an hour, exactly the link the record read through the API hands back. On a public bucket it is the bucket's plain files address, with no token and no expiry.
- **The parts stay reachable**: `$record.<attachment>.url` is the same address, `$record.<attachment>.key` the storage key, and `.name`, `.size` and `.mimeType` what the column recorded, when it recorded them.
- **A file the reader may not read is never addressed.** The row is read for the reader, with the reader's field permissions; a column she may not read resolves to an empty value, and the page carries neither its key nor an address for it.
- **The record governs its file.** A reader who may read the column gets a working link even when the bucket's own `download` role does not name her, exactly as the record read through the API does.
- **A files address built around the token is flagged.** `/api/buckets/<bucket>/files/$record.<attachment>` nests an address in an address: `sovrium validate` warns on a bare attachment token that follows `/files/` in the same string, naming its path and the `$record.<attachment>.key` spelling, and still accepts the config.
- **Presence is about the file.** `isNotEmpty: true` matches a row whose column holds a file, `isEmpty: true` a row whose column holds none.

### On a page bound to one record

The same grammar holds on a page bound to one record — a page `dataSource` in
single mode, a `collection` page, or a component bound in single mode: the bare
token and `.url` are an address that serves the file, `.key`, `.name`, `.size`
and `.mimeType` read what was stored with it, and a `multiple-attachments`
column answers for its first file. A file stored by a hosted form, recorded as
`{ url, name, size, mimeType }` without a `key`, is addressed like any other.
`.raw` prints the stored value as written. A stored `url` names a stored file only when it is one of the bucket's download addresses (the files address or a signed link); an off-site or unrecognised `url` names none, so its row gets no address, no signed link and not the off-site address, while its siblings still resolve. The guard is a step of this story's regression, not a criterion of its own.

### Acceptance Criteria

| Spec ID                                                   | Criterion                                                                                                                                                                                                                  | Status |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-001                    | An attachment token in a row template resolves to a signed link on a private bucket, and the link serves the file                                                                                                          | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-002                    | The key, the name and the address of an attachment stay reachable as parts of the token                                                                                                                                    | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-003                    | An attachment token resolves to the plain files address on a public bucket, with no token                                                                                                                                  | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-004                    | A reader who may not read the attachment column sees the row without the file, and the page carries neither its key nor a link                                                                                             | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-005                    | The presence flags gate a child on whether the row has a file in its attachment column                                                                                                                                     | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-006                    | Validate warns on an attachment token written inside a files address, naming the path and the key spelling, and still accepts the config                                                                                   | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-007                    | A reader who may read the row but may not download from the bucket still gets a link that serves the file                                                                                                                  | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-REGRESSION             | User can draw a thread of messages with each message's file                                                                                                                                                                | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-008                    | On a page bound to one record, the bare attachment token and its `.url` part are the same address and serve the file a form stored; `.name`, `.size` and `.mimeType` print what was stored; `.raw` prints the stored value | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-009                    | On a collection page, an attachment `.url` part serves the file and its `.name`, `.size` and `.mimeType` parts print what was stored                                                                                       | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-010                    | In a component bound to one record, a `multiple-attachments` token answers for its first file, as an address in an image source and by name in text                                                                        | ✅     |
| APP-PAGES-ROW-TEMPLATE-ATTACHMENTS-RECORD-PAGE-REGRESSION | A voice note filed through a form plays on its record page and its collection page                                                                                                                                         | [ ]    |

### Implementation References

- **Row expansion**: `src/presentation/render/resolve/data-source-rows.ts` (`expandDataSourceChildren`), `src/presentation/render/resolve/record-substitution.ts`
- **Rows read for the reader**: `src/presentation/render/resolve/data-source-modes.ts` (`readRowsForCaller`)
- **The signer**: `src/presentation/api/pages/file-url-signer.ts` (`fileUrlSigner`, scope `record`), shared with `file-preview`
- **The API read's decoration, to match**: `src/application/use-cases/tables/attachment-url-enricher.ts`
- **Presence rule**: `src/domain/models/app/automations/comparison-operators.ts` (`isEmptyComparable`)

### Decision References

- **DEC-420**: the address form, the access rule and the back-compat of `$record.<attachment>`

---

## Coverage Summary

| User Story                                        | Title                    | Spec Count | Status |
| ------------------------------------------------- | ------------------------ | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-ROW-TEMPLATE-ATTACHMENTS | Row template attachments | 10         | `[x]`  |
| **Total**                                         |                          | **10**     |        |
