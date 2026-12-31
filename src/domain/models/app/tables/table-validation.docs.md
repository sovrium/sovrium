# Validation

> The checks every write passes: field-level rules, cross-field CHECK constraints and uniqueness, on top of the config check at start.

Use when the person asks: "the email must be required", "no two clients with the same email", "the discount must be between 0 and 100", "the end date must be after the start date".

## Operation

`add_field` with `required: true` adds a field every record must fill:

```bash
sovrium op add_field --json '{"entity": "Clients", "name": "Email", "kind": "email", "required": true}'
```

`unique`, `min`/`max`, `precision` and CHECK constraints have no operation yet: edit the config.

## Config

```yaml
tables:
  - name: bookings
    fields:
      - { id: 1, name: email, type: email, required: true, unique: true }
      - { id: 2, name: discount, type: percentage, min: 0, max: 100, precision: 1 }
      - { id: 3, name: start_date, type: date }
      - { id: 4, name: end_date, type: date }
    constraints:
      - { name: chk_end_after_start, check: 'end_date > start_date' }
```

## Constraints on field rules

- `required` (every field): a value must be present on every record. `unique` (every field): no two records may share the value.
- `min` / `max` (`integer`, `decimal`, `currency`, `percentage`): the value falls within the inclusive range.
- `precision`: decimal places, 1 to 10 on `decimal`, 0 to 10 on `currency` and `percentage`. `currency`: a valid ISO 4217 three-letter code.
- `maxLength` (`rich-text`, `ai-summary`): a `rich-text` write over the cap is refused; an `ai-summary` is truncated to it.
- `maxSelections` (`multi-select`) caps the choices and cannot exceed the option count. `options` (`single-select`, `multi-select`, `status`): values come from the declared list.
- `email` and `url` formats: RFC 5322, and an absolute `http` or `https` address. They hold on every write road; a batch with one bad record stores none.
- `targetLanguage` (`ai-translate`): an ISO 639-1 code, optionally region-suffixed. `categories` / `tags` (`ai-categorize` / `ai-tag`): at least two entries, with no duplicates.
- Each field-type article lists its own rules.

## Constraints on cross-field rules and uniqueness

- A CHECK constraint states a condition over the table's fields in the formula language. One calling a function outside the formula language, or naming something that is not a field, is refused at load. For a rule on the record's state with a message the writer reads, use **Table Rules**.
- `unique: true` on a field, or a top-level `unique: [{ fields: [tenant_id, slug] }]`, covers the records not in the trash. A value held only by a deleted record can be used again. Its `where` and `name`: **Indexes & Constraints**.
- Restoring a record while another holds its value answers `409`. A clash with a record the writer may not read answers `404`, never `409`.
- Two `unique` entries of one table giving the same `name` are refused, naming it.
- A unique key a `foreignKeys` entry references stays unique over deleted records too.
- Turning `unique` on for an existing field is refused while two live rows share a value. The error names the table, the field, the row count and the values; clean the rows or revert the edit. A new unique field with a default is refused the same way when the table holds two live records.
- What the config check at start refuses: **Configuration Refusals at Start**.

## Prove it live

`POST /api/tables/bookings/records` with an `end_date` before `start_date`, or a `discount` of 120, is refused; a second booking with the same `email` answers `409`.
