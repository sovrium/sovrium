# No duplicate customers

> Refuse a second customer with an email address already in the table.

Use when the person asks: "stop people adding the same customer twice", "each email should be unique", "no duplicates in my contacts".

## What it means

A duplicate is two records with the same value in one field. `unique: true` on that field makes the database refuse the second one, from every door: the console, forms, imports and automations.

## Config

```yaml
tables:
  - name: customers
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: email, type: email, required: true, unique: true }
```

## Engine features

- **Tables Overview**: the base properties `required` and `unique`.
- **Validation**: how a refused write is reported.
- **Indexes & Constraints**: a `unique` rule over several fields.

## Prove it live

`sovrium validate` passes. In the operator console (`/_admin`, once the app has `auth`), creating a second customer with an email already used is refused, and the first record is unchanged.

## When they say it's wrong

- "The start fails after adding it": the table already holds duplicates; merge or delete them, then start again.
- "Unique per company, not overall": on the table, `unique: [{ fields: [email, company] }]`.
