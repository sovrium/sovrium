# Field Types

> Every field type a table column can declare, grouped into nine categories, and the base properties all of them share.

Use when the person asks: "add a detail to my clients", "what kinds of information can I keep?", "make the email mandatory", "no two products with the same code", "call this column Company".

## Operation

`add_field` adds one detail to a kind of thing the app has; `add_entities` adds kinds of thing with their details. A `kind` is written as one field type:

| `kind`    | Type               | `kind`        | Type            | `kind`      | Type           |
| --------- | ------------------ | ------------- | --------------- | ----------- | -------------- |
| text      | `single-line-text` | date          | `date`          | email       | `email`        |
| long-text | `long-text`        | date-and-time | `datetime`      | phone       | `phone-number` |
| number    | `decimal`          | yes-no        | `checkbox`      | web-address | `url`          |
| money     | `currency`         | choice        | `single-select` | person      | `user`         |
| percent   | `percentage`       | choices       | `multi-select`  | link        | `relationship` |

```bash
sovrium op add_field --json '{"entity": "Clients", "name": "Company", "kind": "text", "required": true}'
```

Every other type has no operation yet: edit the config below.

## Config

```yaml
tables:
  - name: clients
    fields:
      - { id: 1, name: company, type: single-line-text, required: true, label: Company }
      - { id: 2, name: vat_number, type: single-line-text, unique: true }
      - { id: 3, name: revenue, type: currency, currency: EUR }
```

<!-- sovrium:options BaseFieldSchema -->

### Every type, by category

`sovrium schema` prints the exact list a binary accepts.

| Category      | Field types                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| Text          | `single-line-text`, `long-text`, `rich-text`, `email`, `url`, `phone-number`                         |
| Numeric       | `number`, `integer`, `decimal`, `currency`, `percentage`, `rating`, `progress`                       |
| Date and time | `date`, `datetime`, `time`, `duration`, `created-at`, `updated-at`, `deleted-at`                     |
| Selection     | `checkbox`, `single-select`, `multi-select`, `status`                                                |
| Relational    | `relationship`, `lookup`, `rollup`                                                                   |
| Media         | `single-attachment`, `multiple-attachments`, `signature`, `barcode`                                  |
| User          | `user`, `created-by`, `updated-by`, `deleted-by`                                                     |
| Advanced      | `formula`, `count`, `autonumber`, `button`, `json`, `array`, `sheet`, `geolocation`, `color`, `code` |
| AI            | `ai-generate`, `ai-summary`, `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag`, `ai-translate` |

## Constraints

- A type decides the database column, its constraint, and what filters and aggregations can do. A phone number is text; a duration is stored in seconds.
- Refused when the config is decoded: a property of another type. Remove it, or change `type`.
- Changing `type` on a table that holds data is a migration. Changing `label`, the order or most type options is not.
- A field needs no `id`.
- In a multi-language app a `label` may be a `$t:` key: the grid header, the form label and the record drawer show it in the page's language, unless they declare their own. With `translations: { fr: { clients.company: Société } }` and `label: '$t:clients.company'`, `/fr/clients` reads « Société ».

## Prove it live

`sovrium op where_is --json '{"query": "company"}'` answers `found`, naming Clients and the page that shows it.
