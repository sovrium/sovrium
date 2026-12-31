# Signature Fields

> The `signature` field: one signature per record, drawn or typed, with its signer, instant and statement, written once.

Use when the person asks: "let the client sign the quote", "capture a signature on delivery", "who signed and when?", "the signature cannot be changed afterwards".

## Operation

No operation ships for this yet: edit the config below. A person signs through a `signature-pad` component.

## Config

```yaml
buckets:
  - name: signatures
tables:
  - name: quotes
    fields:
      - { id: 1, name: client_signature, type: signature, bucket: signatures }
```

<!-- sovrium:options SignatureFieldSchema -->

The pad calls `POST /api/tables/{table}/records/{id}/signatures/{field}`, a multipart request with the consent, a PNG drawing or a typed name, the page and the SHA-256 of the statement shown. The server writes every part: the image in the bucket, `signerName`, `signedAt`, `method` (`drawn` or typed), `statement`, and `identity.kind` (`account` for a signed-in signer, `imported` from `sovrium seed`). The value holds no email, phone or network address.

## Constraints

- A signature is written once; it cannot be replaced or cleared. Of simultaneous first signatures, one wins.
- A caller not signed in, or who may not write the field, gets `404`.
- No consent: `400`, code `CONSENT_REQUIRED`. Ask the signer to tick the consent.
- An image that is not a readable PNG of at most 512 KB and 2000 × 800 pixels: `400`, code `IMAGE_INVALID`.
- The statement does not match the record as its signer reads it, or the page does not draw the pad for that record: `409`, code `STATEMENT_CHANGED`. Reload the page and sign again.
- A field already signed: `400`, `<field> is already signed and cannot be changed`.
- A field a signing flow signs (`signers[].field` under `signatures`) is signed through that flow's links only; its route answers `404`.
- Refused `400`: every other write setting the field (create, update, batch, grid bulk edit, upsert, CSV import, form mapping, automation, agent tool). Sending the stored value back unchanged is accepted.
- `bucket` must name a declared bucket, or `system`.
- Name each signature field for what it signs, such as `quote_acceptance`.
- `sovrium seed` takes `{ image, signerName, statement, method }` (plus optional `signedAt`) or a version 2 value, stored as `imported` without `evidenceId`.
- A value stored by an earlier version has no `version` and reads with `"provenance": "client-asserted"`. A CSV export writes the value as JSON.
- Purging the record deletes the image, unless another signature still names it.
- Erasing the signer's account sets `signerName` to `[erased]` and the image key to `null`, drops the account id, and deletes the image. `signedAt`, `method` and `statement` stay.

## Prove it live

`GET /api/tables/quotes/records/1` answers `"client_signature"` as one object with `"version": 2`, `signerName`, `signedAt` and `statement`; signing again answers `400`.
