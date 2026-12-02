# Field Types

> Every field type a table column can declare, grouped into nine categories, and the base properties all of them share.

A table's `fields` array declares its columns. Every field shares the same base properties, and its `type` adds the rest.

```yaml
tables:
  - name: clients
    fields:
      - { id: 1, name: company, type: single-line-text, required: true }
      - { id: 2, name: revenue, type: currency, currency: EUR }
```

## The categories

`sovrium schema` prints the exact list a binary accepts. This table groups every type:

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

A type decides the database column, its constraint and what filters and aggregations can do. A phone number is text, and a duration is stored in seconds.

:::details Changing a field's type

- A property of another type is refused when the config is decoded. Remove it, or change `type`.
- Changing `type` on a table that holds data is a migration. Changing `label`, the order or most type options is not.

:::

## A translated field label

In a multi-language app, a field's `label` may be a `$t:` key. The grid's column header, the form label and the record drawer's label show it in the page's language, unless they declare their own.

```yaml
languages:
  default: en
  supported:
    - { code: en, locale: en-US, label: English }
    - { code: fr, locale: fr-FR, label: Français }
  translations:
    en: { clients.company: Company }
    fr: { clients.company: Société }
tables:
  - name: clients
    fields:
      - { name: company, type: single-line-text, label: '$t:clients.company' }
```

At `/fr/clients` the column reads « Société ». At `/clients` it reads "Company".

## Base field properties

<!-- sovrium:options BaseFieldSchema -->
