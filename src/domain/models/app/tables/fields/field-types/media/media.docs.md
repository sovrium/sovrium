# Attachment & Media Fields

> File uploads with bucket, MIME, size and thumbnail controls, plus the barcode field that shares their directory.

Four media field types store files, signatures and scannable codes. Each also takes the base field properties every type shares.

| Type                   | Stores                       |
| ---------------------- | ---------------------------- |
| `single-attachment`    | A single uploaded file.      |
| `multiple-attachments` | Several uploaded files.      |
| `barcode`              | A scannable barcode value.   |
| `signature`            | One signature, written once. |

## `single-attachment`

One uploaded file: an avatar, a document, an image.

```yaml
- id: 1
  name: avatar
  type: single-attachment
  bucket: avatars
  allowedFileTypes: [image/png, image/jpeg]
  maxFileSize: 2097152
```

Without `bucket`, the file goes to the built-in `system` bucket, which has no permissions of its own. Name a bucket declared in `app.buckets` when access rules matter.

<!-- sovrium:options SingleAttachmentFieldSchema -->

## `multiple-attachments`

Several files on one record.

```yaml
- id: 2
  name: documents
  type: multiple-attachments
  bucket: contracts
  maxFiles: 10
```

`maxSize` is per file: `maxFiles: 10` with `maxSize: 5242880` accepts 50 MB in total.

<!-- sovrium:options MultipleAttachmentsFieldSchema -->

## `barcode`

A scannable value and its symbology, set once per field. The value is text, so leading zeros survive.

```yaml
- { id: 3, name: sku, type: barcode, format: ean13 }
```

<!-- sovrium:options BarcodeFieldSchema -->

## `signature`

One signature: the mark as an image in a bucket, the signer's name, the instant, drawn or typed, the statement agreed to, and how the signer was identified. A person signs through a `signature-pad`, and the server writes every part.

```yaml
- { id: 4, name: client_signature, type: signature, bucket: signatures }
```

The pad calls `POST /api/tables/{table}/records/{id}/signatures/{field}`. The multipart request carries the consent, a PNG drawing or a typed name, the page and the SHA-256 of the statement shown.

A signature is written once. It cannot be replaced or cleared afterwards.

:::details When signing is refused

- A caller who is not signed in, or may not write the field, gets `404`.
- No consent: `400`, code `CONSENT_REQUIRED`. Ask the signer to tick the consent.
- An image that is not a PNG of at most 512 KB and 2000 × 800 pixels: `400`, code `IMAGE_INVALID`.
- The statement no longer matches the record: `409`, code `STATEMENT_CHANGED`. Reload the page and sign again.
- A field already signed: `400`, `<field> is already signed and cannot be changed`. Of simultaneous first signatures, one wins.
- A field a signing flow signs (`signers[].field` under `signatures`) is signed through that flow's links only. Its route answers `404`.
- Every other write that sets the field (create, update, batch, grid bulk edit, upsert, CSV import, form mapping, automation, agent tool) is refused `400`. Sending the stored value back unchanged is accepted.
- `bucket` must name a declared bucket, or `system`.

:::

The records API answers the value as one JSON object on both engines:

```json
{
  "version": 2,
  "evidenceId": "0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c",
  "image": "signature-evidence/0b8e3f0c-1d2e-4f5a-8b9c-0d1e2f3a4b5c.png",
  "signerName": "Claude Rousseau",
  "signedAt": "2026-11-02T09:00:00.000Z",
  "statement": "I approve the quote of 4 120 € for Atelier Rousseau.",
  "method": "drawn",
  "identity": { "kind": "account", "userId": "…" }
}
```

`identity.kind` is `account` for a signed-in signer, `imported` for a value from `sovrium seed`. The value holds no email, phone or network address.

:::details Seeds, exports, purges and erasure

- `sovrium seed` takes `{ image, signerName, statement, method }` (plus optional `signedAt`) or a version 2 value, and stores it as `imported`, without `evidenceId`.
- A value stored by an earlier version has no `version`, and reads with `"provenance": "client-asserted"`.
- A CSV export writes the value as JSON.
- Purging the record deletes the image, unless another signature still names it.
- Erasing the signer's account sets `signerName` to `[erased]` and the image key to `null`, drops the account id, and deletes the image. `signedAt`, `method` and `statement` stay.

:::

<!-- sovrium:options SignatureFieldSchema -->
