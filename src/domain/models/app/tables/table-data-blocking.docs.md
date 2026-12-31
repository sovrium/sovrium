# Blocking Sensitive Values

> Refuse any write that holds a card number, a bank account number or a national id in the fields a `block` rule reads, on every write road.

Use when the person asks: "don't let anyone paste a card number in the notes", "refuse IBANs in the comments field", "make sure no social security number gets stored", "the form must reject card numbers".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: support_requests
    fields:
      - { id: 1, name: subject, type: single-line-text }
      - { id: 2, name: details, type: long-text }
    dataProtection:
      - { detect: card-number, fields: [details], action: block } # left out, fields reads every text field
      - { detect: iban, action: block }
```

## Constraints on a blocked write

- A write holding a match is refused with `400 DATA_PROTECTION_BLOCKED`, naming the field and the detector, never the value. Nothing is written and no automation runs.
- It holds on every write road: the records API, a hosted form, an automation step, the MCP tools, the AI chat, `sovrium seed` and `sovrium import --apply`.
- A hosted form shows it under the field: « This answer looks like a card number, which this form does not accept. » A form's draft and autosave are refused the same way. A refused answer holds no place on a one-answer-per-person form: correct it and send it.
- An AI field's output holding a match is not stored; the field keeps its previous value. A rule without `fields` covers every AI field.
- `sovrium seed` and `sovrium import --apply` name the file, the record, the field and the detector, and write nothing of the run.
- `revealTo` on a `block` rule is refused at load.

## Constraints on what a detector reads

- It reads fullwidth characters, digits of any script, any space character, and `-`, `.` or `/` between digits. Zero-width characters and the soft hyphen are ignored. An IBAN reads in either case.
- A `rich-text` value reads as its visible text plus its attribute values (a link's address, an image's alternative text). A character written as a reference (`&#52;`) is masked whole.
- A value over 100,000 characters counts as a match: `block` refuses it, `mask` masks it whole.
- It misses a number in words or letters, one split across fields or records, a value inside an attachment, and an encoded value such as Base64. Treat a rule as a safety net.
- The detectors and what each recognises: **Data Protection**.

## Prove it live

`POST /api/tables/support_requests/records` with `{ "fields": { "details": "card 4242 4242 4242 4242" } }` answers `400 DATA_PROTECTION_BLOCKED` naming `details` and `card-number`, and `GET /api/tables/support_requests/records` lists no new record.
