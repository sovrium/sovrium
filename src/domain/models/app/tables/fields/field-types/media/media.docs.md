# Attachment & Media Fields

> File uploads with bucket, MIME, size and thumbnail controls, plus the barcode field that shares their directory.

Use when the person asks: "attach the signed contract to each client", "add a photo to each product", "upload several documents per project", "store each item's barcode".

## Operation

No operation ships for this yet: an upload needs storage, so `add_field` has no file kind. Edit the config below.

## Config

```yaml
buckets:
  - name: contracts
tables:
  - name: clients
    fields:
      - {
          id: 1,
          name: avatar,
          type: single-attachment,
          allowedFileTypes: [image/png, image/jpeg],
          maxFileSize: 2097152,
        }
      - { id: 2, name: documents, type: multiple-attachments, bucket: contracts, maxFiles: 10 }
      - { id: 3, name: sku, type: barcode, format: ean13 } # text: leading zeros survive
```

### `single-attachment`

<!-- sovrium:options SingleAttachmentFieldSchema -->

### `multiple-attachments`

<!-- sovrium:options MultipleAttachmentsFieldSchema -->

### `barcode`

<!-- sovrium:options BarcodeFieldSchema -->

## Constraints

- Without `bucket`, a file goes to the built-in `system` bucket, which has no permissions of its own. Name a bucket declared in `buckets` when access rules matter.
- `maxSize` on `multiple-attachments` is per file: `maxFiles: 10` with `maxSize: 5242880` accepts 50 MB in total.
- A record write naming more files than `maxFiles` is refused (`400`), in a batch too.
- A file sent inside the create of its record (`{ name, content }`, base64) is kept with the record only: a create refused by the table's row rule keeps no file. An automation's record step refused by the table keeps none either.
- In an edit form, saving keeps the files already there: only a file added or removed changes. Removing the last one empties the field.
- A `barcode`'s symbology (`format`) is set once per field; the value is text.
- A signature someone draws or types is a `signature` field: see **Signature Fields**.

## Prove it live

`sovrium validate app.yaml` passes, then the client form shows an upload control for "Documents" that refuses an eleventh file.
