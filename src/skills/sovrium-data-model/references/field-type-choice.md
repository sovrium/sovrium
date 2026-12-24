# Field type choice

Which field type to write by hand, for a need. Through `add_field` or `add_entities`, the operation maps the person's word (`money`, `date`, `choice`, `link`…) to the type itself.

| You need                                        | Choose                                                 | Not                                    |
| ----------------------------------------------- | ------------------------------------------------------ | -------------------------------------- |
| Free text a person types                        | `single-line-text`, `long-text`, `rich-text`           | `single-select` with an "Other" option |
| A small fixed vocabulary                        | `single-select`, `multi-select`, `status`              | a text field and a promise             |
| A vocabulary that grows attributes              | a table + `relationship`                               | a select with encoded names            |
| A value from a related record                   | `lookup`                                               | a copied text field                    |
| A total, min, max, average over related records | `rollup`                                               | a number updated by an automation      |
| How many related records                        | `count`                                                | a number field                         |
| A value computed from the same row              | `formula`                                              | an automation writing a field          |
| Money                                           | `currency`                                             | `decimal` plus a currency text field   |
| Who and when                                    | `created-by`, `created-at`, `updated-by`, `updated-at` | fields filled by hand                  |
| A person's agreement, with evidence             | `signature`, signed through a pad or a signing flow    | a checkbox, an image, or a typed name  |

The full list with every option, generated from the binary you run: `references/field-types.generated.md`, or `sovrium docs config tables[].fields[].type`.
