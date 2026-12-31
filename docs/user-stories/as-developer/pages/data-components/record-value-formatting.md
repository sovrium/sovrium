# Record Value Formatting

> **Feature Area**: Pages - Data Components
> **E2E Specs**: `specs/pages/data-components/record-value-formatting.spec.ts`
> **Schema**: `src/domain/models/app/pages/substitute-record-vars.ts` (the `$record.*` grammar, with its `.raw` suffix)

---

## Overview

`$record.<field>` in page text prints a value the way the components that know its field do — a data-table column, a `record-field`, a KPI, a chart axis — so a sentence and the `record-field` beside it agree about the same value on the same page. [DEC-410](../../../decisions.md) records the decision; [DEC-438](../../../decisions.md) covers the percentage, checkbox, option and duration types, and [DEC-439](../../../decisions.md) the templates the browser fills.

---

## US-PAGES-DATA-COMPONENTS-RECORD-VALUE-FORMATTING: Record value formatting

**As a** developer,
**I want to** a date, a date-time, an amount, a percentage, a yes/no, an option or a duration written into page text with `$record.<field>` to read the way the rest of the page shows it,
**so that** a record page says `Paid Mar 20, 2025 at 02:05 PM` and `Total €1,250.50` without a component per value, and still links and confirms on the stored value.

### Configuration

```yaml
pages:
  - name: invoice
    path: /invoices/:number
    meta: { lang: en-US, title: Invoice, description: One invoice }
    collection: { table: invoices, slugField: number }
    components:
      - { type: text, content: 'Issued $record.issued_on' }
      - { type: text, content: 'Total due: $record.total' }
      - { type: text, content: 'Stored as $record.paid_at.raw' }
      - type: link
        content: Every invoice issued that day
        props: { href: '/invoices?issued=$record.issued_on' }
```

### The `.raw` suffix

The `$record.` grammar has one suffix, `.raw`.

### Where a value is formatted, and where it is not

A token is formatted where a reader reads it as prose: a component's `content`, a text child, a confirm's `title` and `message`, a `description-list` `detail`, a breadcrumb's `currentLabel`, and the page's `meta.title` and `meta.description`. Inside an author's HTML `content`, a token in the text between tags is formatted and a token inside a tag — an attribute value — is not.

Everywhere else the token keeps the stored value: a link's `href`, an image's `src`, any other prop, an action's `path`, `url` and inputs, a form field's default, a confirm's type-to-confirm phrase (`input.matchValue`), filters, and every other `meta` value. A link built from `Mar 14, 2025` would not resolve, and a confirm that asks for a formatted amount could not be typed from what is stored.

### Which types, in which language

The field's type is read from the table the record came from: a collection page's `collection.table`, or a component's `dataSource.table`, for one record or for each row of a list. The formats are the ones a `record-field` with no `format` uses:

| Field type                                                                         | Prints as                                                               |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `date`                                                                             | the day and the month, and the year when not this year (`Mar 14, 2025`) |
| `datetime`, `created-at`, `updated-at`, and the record's `createdAt` / `updatedAt` | the date and the time (`Mar 20, 2025 at 02:05 PM`)                      |
| `currency`                                                                         | the amount in the field's currency (`€1,250.50`)                        |
| `percentage`                                                                       | the number with `%` and the field's `precision` decimals (`12.5%`)      |
| `checkbox`                                                                         | yes or no in the page's language (`Yes`, `Oui`)                         |
| `single-select`, `status`                                                          | the option's label (`Sent to client`)                                   |
| `multi-select`                                                                     | the options' labels, as the language writes a list (`Urgent and Legal`) |
| `duration`                                                                         | `h:mm`, or `h:mm:ss` when the field's `displayFormat` says so (`1:30`)  |
| any other type                                                                     | the stored value                                                        |

A `number`, `integer` or `decimal` keeps its stored value: a year or a reference printed with a thousands separator (`2,026`) is wrong.

The language is the page's own (`<html lang>`), and the time zone the operator's (`SOVRIUM_TIMEZONE`, UTC when unset) — except for a `datetime` field that declares its own `timeZone`, which prints in that zone, as the grid shows it. A `date` is a calendar day and prints the same day in every zone. A `record-field` with no `format` follows the same rules, so the two print the same text, with one exception: a `local` field is kept in the reader's own zone, which a `record-field` reads in the reader's browser, while page text, written by the server, which does not know that zone, reads it in the operator's.

### Filled in the browser, read the same

A drawer's children and its actions' confirm prompts, a kanban card, a list or search `itemTemplate`: these are filled in the browser, for a record chosen after the page loaded. They print a value exactly as the server prints it on a record page — the same table, the page's language, the operator's time zone — so a value never reads one way on a page and another in the drawer opened from it. Their addresses (a fetch action's `url` and `body`, a card's `onClick`) keep the stored value, as on the server.

### `.raw` keeps the stored value

"The stored value" is the value the records API returns: a date `2025-03-14`, a date-time `2025-03-20T14:05:00.000Z`, an amount `1250.5`, on either database.

`$record.paid_at.raw` prints `2025-03-20T14:05:00.000Z` in a sentence. The suffix is never printed, is accepted at every site (where nothing is formatted it changes nothing), and may close each member of a fallback chain.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                    | Status |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-RECORD-FORMAT-001 | On a record page, a `date`, a `datetime` and a `currency` field written into page text print formatted, exactly as a `record-field` with no `format` prints them, while a number field prints as stored                                                                                      | ✅     |
| APP-PAGES-RECORD-FORMAT-002 | `$record.<field>.raw` prints the stored value in page text, and the `.raw` suffix is never printed                                                                                                                                                                                           | ✅     |
| APP-PAGES-RECORD-FORMAT-003 | On a French page with the operator time zone set to Paris, page text and a `record-field` both print the date, the time and the amount in French and in Paris time                                                                                                                           | ✅     |
| APP-PAGES-RECORD-FORMAT-004 | A link's `href`, an attribute inside an author's HTML content and a type-to-confirm phrase keep the stored value, while the text beside them is formatted                                                                                                                                    | ✅     |
| APP-PAGES-RECORD-FORMAT-005 | Each row of a list bound to a table prints its own date and amount formatted                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-RECORD-FORMAT-006 | A confirm title and message, a description-list detail, a breadcrumb current label and the page title and description print a record value formatted, as page text does                                                                                                                      | ✅     |
| APP-PAGES-RECORD-FORMAT-007 | A date-time field declaring its own time zone prints in that zone, in page text and in a record-field alike, and a record-field of a local one in the reader's own zone                                                                                                                      | ✅     |
| APP-PAGES-RECORD-FORMAT-008 | A percentage, a checkbox, an option, several options and a duration in page text print as the grid shows them and as a record-field prints them, while `.raw` keeps each stored value                                                                                                        | ✅     |
| APP-PAGES-RECORD-FORMAT-009 | On a French page, a percentage, a checkbox and several options print in French                                                                                                                                                                                                               | ✅     |
| APP-PAGES-RECORD-FORMAT-010 | A record drawer filled in the browser prints its children and its action's confirm exactly as the record page prints the same record                                                                                                                                                         | ✅     |
| APP-PAGES-RECORD-FORMAT-011 | A kanban card filled in the browser prints a date, an amount and an option's label as the record page does                                                                                                                                                                                   | ✅     |
| APP-PAGES-RECORD-FORMAT-012 | A `record-field` in the row of a list bound to a table prints a multi-select and a date exactly as the same `record-field` prints them on the record page, on SQLite and PostgreSQL alike                                                                                                    | ✅     |
| APP-PAGES-RECORD-FORMAT-013 | A page bound to a system record, whose values carry no field type, prints an ISO 8601 instant as a date and a time in the page language (in a sentence and in a description list, as a `datetime` column prints it), while a link's address built from the same token keeps the instant      | ✅     |
| APP-PAGES-RECORD-FORMAT-014 | A page bound to a system record prints a list value joined as the page language joins a list (`spring, promo, q3-launch`; `spring, promo et q3-launch` in French) in a sentence and in a description list, never run together as `spring,promo,q3-launch`                                    | ✅     |
| APP-PAGES-RECORD-FORMAT-015 | Each row of a list bound to a table prints a `relationship` field as its linked record's display field and a `user` field as the person's name, in page text and in a description list, as the record page prints them, while a link's address built from the same field keeps the stored id | ✅     |
| APP-PAGES-RECORD-FORMAT-016 | Page text substituting a `timeZone: local` date-time reads in the reader's own zone, the same hour as the `record-field` beside it, while a field declaring its own zone keeps that zone and a field with none keeps the operator's                                                          | ✅     |

### Implementation Notes

- **One table of default formats.** The map from field type to format lives in one shared place; a text token and a `record-field` read it, and `formatCellValue` with `resolveValueCurrency` do the formatting.
- **The table name reaches every text site.** A list row carries the table it was read from.
- **`-001`, `-003` and `-005` each pair a formatted value with a control**: the `record-field` beside it, or a number that must not change. Without them, an implementation that printed nothing would pass.
- **More types and the browser ([DEC-438](../../../decisions.md), [DEC-439](../../../decisions.md)).** `-008` to `-011` extend the same table to a percentage, a checkbox, options and a duration, and the same formatting to templates the browser fills. The formatter lives in the domain kernel, so the server and the islands share one copy. `-010` reads the record page's text first and compares the drawer's with it, so a browser that formatted differently from the server fails it.
- **A list row's `record-field` reads its table too ([DEC-468](../../../decisions.md)).** `-012`: the record page's own `record-field` is the reference the row is compared with.
- **A system record has no field types (`-013`, `-014`).** A page bound with `dataSource.system` reads JSON that names no field type, so the format is read off the VALUE: a string that is an ISO 8601 instant prints as the `datetime` format does, and an array as `storedValueText` joins it. Address sites keep the stored value, exactly as `-004` requires.
- **A `local` date-time in a sentence reads in the reader's zone ([DEC-1355](../../../decisions.md)).** `-016`: the substituted value is written inside the same `<time datetime data-reader-zone>` element the `record-field` uses, so the one reader-zone script rewrites both. Where the value cannot carry an element (the page's `meta.title` and `meta.description`, an attribute, an address, a confirm's text, author HTML in `content`) it keeps the operator's zone. The control is the record-field beside it in the reader's context, and a New York due time that must not move.
- **`-004` is the reason the sites are split.** It fails for an implementation that formats everywhere, and its text half fails for one that formats nowhere.

### Implementation References

- **Substitutor**: `src/domain/models/app/pages/substitute-record-vars.ts` → `substituteScopedVars` (the `transformValue` hook already applies to substituted values only)
- **Text sites**: `src/presentation/render/resolve/record-substitution.ts` → `substituteScopesInContent`, string children in `substituteRecordInComponent`; `src/presentation/render/resolve/data-source-rows.ts` → `expandDataSourceChildren`, `substituteRecordInCollectionTemplate`
- **Formats reused**: `src/domain/models/app/tables/cell-value-format.ts` → `formatCellValue`; `src/presentation/render/props/record-value-format.ts` → `formatRecordValue`, `pageRecordOf` (the one default-format table, read by `record-field-component.tsx` too)
- **E2E Spec**: `specs/pages/data-components/record-value-formatting.spec.ts`

### Regression Test

| Spec ID                                | Workflow                                                                                                  | Status |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-RECORD-FORMAT-REGRESSION`   | An accountant reads an invoice page in her language and voids it on its date                              | `[x]`  |
| `APP-PAGES-RECORD-FORMAT-REGRESSION-2` | An accountant reads the same invoice on its page, in a drawer and on a board, and every value reads alike | `[ ]`  |
| `APP-PAGES-RECORD-FORMAT-REGRESSION-3` | A shopper reads the same colours and restock date in the catalogue list as on the item page               | `[x]`  |

---

## Coverage Summary

| User Story                                       | Title                   | Spec Count            | Status |
| ------------------------------------------------ | ----------------------- | --------------------- | ------ |
| US-PAGES-DATA-COMPONENTS-RECORD-VALUE-FORMATTING | Record value formatting | 16                    | `[x]`  |
| **Total**                                        |                         | **16 + 3 regression** |        |
