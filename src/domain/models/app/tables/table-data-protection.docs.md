# Data Protection

> Say who may take a table's records out in bulk, and refuse or mask the card numbers, bank account numbers and national ids typed into it.

Use when the person asks: "only billing may export the customer list", "stop people copying or printing this table", "don't let anyone type a card number into notes", "hide card numbers except from billing".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }], roles: [{ name: billing }, { name: assistant }] }
tables:
  - name: customers
    fields:
      - { id: 1, name: company, type: single-line-text }
      - { id: 2, name: card, type: single-line-text }
      - { id: 3, name: notes, type: long-text }
    permissions:
      read: [billing, assistant, admin]
      update: [billing, assistant, admin]
      export: [billing, admin] # who may download, among the readers
    dataProtection:
      - { detect: card-number, fields: [card], action: mask, revealTo: [billing] }
      - { detect: card-number, fields: [notes], action: block }
```

## Constraints on `export`

- `permissions.export` takes the same values as `read` and can only narrow it. Left out, every reader may export.
- It covers the CSV and JSON export, the calendar feed, and the copy and print of every component drawing the table.
- Outside it, the export and the calendar feed answer `404` (a feed she minted before the rule too). A copy puts nothing on the clipboard and says « Copying is turned off for this table. ». A printed page leaves the records out and says « Printing is turned off for this table. ».
- It does not stop the records list, the views and the MCP list tools paging through every record she may read. To keep records from a reader, narrow `read`.
- The audience is judged on the account's role, its groups and the role a record grant gives. A reader admitted only through a grant exports the records that grant opens.

## Constraints on detectors

- Each detector checks the structure of what it recognises, so a date or an order reference does not match.
- `card-number`: 13 to 19 digits, with spaces, hyphens, dots or slashes between them, passing the Luhn check.
- `iban`: a bank account number (IBAN), with or without spaces, passing mod-97.
- `email`: an email address. `phone`: `+` and 8 to 15 digits, or a 10-digit national number starting with `0`.
- `fr-nir`: a French social-security number with its two-digit key.
- `us-ssn`: a US social-security number written `123-45-6789`, `123.45.6789` or `123 45 6789`, with an area, group and serial that are issued.
- `fields` names the text fields a rule reads. Left out, it reads every text field of the table.
- What `block` refuses: **Blocking Sensitive Values**. What `mask` hides: **Masking Sensitive Values**.

## Constraints at load

- Refused: an unknown detector, a covered field that is missing or not text, `revealTo` on a `block` rule, an empty `fields` or `revealTo`, a `revealTo` role the app does not declare, an `export` wider than `read`, and any rule on a table whose rows live in an outside database, which no rule reaches.
- With `SOVRIUM_FORM_FILE_UPLOADS=off`, the server refuses to start an app whose form asks for a file, naming the form, the question and the variable: **Security Hardening**.

## Prove it live

Signed in as `assistant`, `GET /api/tables/customers/export` answers `404` while `billing` gets the file; a `POST` with a card number in `notes` answers `400 DATA_PROTECTION_BLOCKED`.

<!-- sovrium:options DataProtectionRuleSchema -->
