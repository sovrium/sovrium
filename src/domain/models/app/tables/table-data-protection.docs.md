# Data Protection

> Say who may take a table's records out in bulk, and refuse or mask the card numbers, bank account numbers and national ids typed into it.

`permissions.export` names who may download a table's records. `dataProtection` lists rules that refuse (`block`) or mask (`mask`) the values a built-in detector recognises.

```yaml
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
      - detect: card-number
        fields: [card]
        action: mask
        revealTo: [billing]
      - detect: card-number
        fields: [notes]
        action: block
```

## Who may take the records out

`permissions.export` takes the same values as `read` and can only narrow it. It covers the CSV and JSON export, the calendar feed, and the copy and print of every component drawing the table. Left out, every reader may export.

Outside it, the export and the calendar feed answer `404`. A copy puts nothing on the clipboard and says « Copying is turned off for this table. ». A printed page leaves the records out and says « Printing is turned off for this table. ».

:::details What `export` does not stop

- The records list, the views and the MCP list tools still page through every record she may read. To keep records from a reader, narrow `read`.
- The audience is judged on the account's role, its groups and the role a record grant gives. A reader admitted only through a grant exports the records that grant opens.
- A calendar feed she minted before the rule answers `404` too.

:::

## Detectors

Each detector checks the structure of what it recognises, so a date or an order reference does not match:

| `detect`      | Recognises                                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `card-number` | 13 to 19 digits, with spaces, hyphens, dots or slashes between them, passing the Luhn check                                       |
| `iban`        | a bank account number (IBAN), with or without spaces, passing mod-97                                                              |
| `email`       | an email address                                                                                                                  |
| `phone`       | `+` and 8 to 15 digits, or a 10-digit national number starting with `0`                                                           |
| `fr-nir`      | a French social-security number with its two-digit key                                                                            |
| `us-ssn`      | a US social-security number written `123-45-6789`, `123.45.6789` or `123 45 6789`, with an area, group and serial that are issued |

`fields` names the text fields a rule reads. Left out, it reads every text field of the table.

:::details What a detector reads and misses

- It reads fullwidth characters, digits of any script, any space character, and `-`, `.` or `/` between digits. Zero-width characters and the soft hyphen are ignored. An IBAN reads in either case.
- A `rich-text` value reads as its visible text plus its attribute values (a link's address, an image's alternative text). A character written as a reference (`&#52;`) is masked whole.
- A value over 100,000 characters counts as a match: `block` refuses it, `mask` masks it whole.
- It misses a number in words or letters, one split across fields or records, a value inside an attachment, and an encoded value such as Base64. Treat a rule as a safety net.

:::

## Block

A `block` rule refuses a write holding a match with `400 DATA_PROTECTION_BLOCKED`, naming the field and the detector, never the value. Nothing is written and no automation runs.

It holds on every write road: the records API, a hosted form, an automation step, the MCP tools, the AI chat, `sovrium seed` and `sovrium import --apply`. A hosted form shows it under the field: « This answer looks like a card number, which this form does not accept. »

:::details Where else `block` applies

- An AI field's output holding a match is not stored; the field keeps its previous value. A rule without `fields` covers every AI field.
- `sovrium seed` and `sovrium import --apply` name the file, the record, the field and the detector, and write nothing of the run.
- A form's draft and autosave are refused the same way. A refused answer holds no place on a one-answer-per-person form: correct it and send it.

:::

## Mask

A `mask` rule keeps the value and shows it to readers outside `revealTo` with every letter and digit but the last four replaced: `•••• •••• •••• 4242`. Administrators always read it whole. Left out, `revealTo` reveals to administrators only.

The masked text is what she gets everywhere: the API, the export, pages, history, live updates and MCP tools. Her searches skip the field, a filter on it matches no row (emptiness tests excepted), a sort on it is ignored, and grouping by it or counting its distinct values is refused.

:::details Writing back a masked field

- Sending the masked text back unchanged keeps the stored value, so a record saved as read loses nothing.
- Sending an edited masked text (still holding `•`) answers `400` naming the field. Send the field whole or leave it out.
- An upsert or import merging on a field she reads masked answers `400`. A reader `revealTo` lists may merge on it.
- Automations, templates, `defaultValue` and cross-field validation read the stored value. A template that writes a masked field into a message sends it whole.

:::

:::details Where a masked field is refused at load

No configuration may compare or show its stored text: a view's sort, group or filter, a formula, a lookup or rollup, an AI field, a relationship's `displayField`, `unique`, a page's route parameter or data-source sort and filter, and any component key that groups, sorts, labels, positions, aggregates or searches by a field. The error names the place, the field and the rule. To show the value, draw the field itself.

- A component template is judged where it is used, with the table it receives there, its data source's filter, sort and route parameter included.
- A collection page is judged too: its slug field, its filter and its `scope`.
- A page or view read only by `revealTo` roles is refused too.
- The AI chat neither names nor reads a field she reads masked.

:::

<!-- sovrium:options DataProtectionRuleSchema -->

:::details What else is refused at load

An unknown detector, a covered field that is missing or not text, `revealTo` on a `block` rule, an empty `fields` or `revealTo`, a `revealTo` role the app does not declare, an `export` wider than `read`, and any rule on a table whose rows live in an outside database, which no rule reaches.

:::

## File questions on forms

With `SOVRIUM_FORM_FILE_UPLOADS=off`, the server refuses to start an app whose form asks for a file, naming the form, the question and the variable. See [Security hardening](/en/docs/security-hardening).
