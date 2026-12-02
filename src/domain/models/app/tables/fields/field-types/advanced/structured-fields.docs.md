# Structured Fields

> Six field types holding a value with more shape than a string or a number: nested data, lists, spreadsheets, colours, source code and coordinates.

| Type          | Stores                               |
| ------------- | ------------------------------------ |
| `json`        | Structured JSON data                 |
| `array`       | A list of values                     |
| `sheet`       | A spreadsheet of several sheets      |
| `color`       | A hex colour value                   |
| `code`        | Source code with syntax highlighting |
| `geolocation` | Latitude and longitude coordinates   |

A `barcode` is a media field, documented with the attachment fields.

## `json`

```yaml
- { id: 5, name: metadata, type: json, required: false }
```

`schema` validates nothing: any value is accepted. Check the shape in an automation if it matters.

<!-- sovrium:options JsonFieldSchema -->

## `array`

```yaml
- { id: 6, name: tags, type: array, itemType: string, maxItems: 10 }
```

`itemType` and `maxItems` are enforced. Without `itemType`, the list holds text.

| `itemType`                     | Element type       |
| ------------------------------ | ------------------ |
| `text`, `string`, `varchar`    | `TEXT`             |
| `integer`, `int`               | `INTEGER`          |
| `bigint`                       | `BIGINT`           |
| `smallint`                     | `SMALLINT`         |
| `decimal`, `numeric`, `number` | `DECIMAL`          |
| `float`, `double`              | `DOUBLE PRECISION` |
| `real`                         | `REAL`             |
| `boolean`, `bool`              | `BOOLEAN`          |
| `date`                         | `DATE`             |
| `datetime`, `timestamp`        | `TIMESTAMPTZ`      |
| `time`                         | `TIME`             |
| `uuid`                         | `UUID`             |
| `json`, `jsonb`                | `JSONB`            |

An unknown `itemType` is refused at validation, by name. On SQLite every array is stored as JSON text, so the same config works on both engines.

<!-- sovrium:options ArrayFieldSchema -->

## `sheet`

A `sheet` holds a spreadsheet: several sheets of cells, each a value or a formula. The `spreadsheet` component edits it on a page.

```yaml
- { id: 2, name: workbook, type: sheet, maxCells: 50000 }
```

A new record's sheet is one empty `Sheet1` of 1000 rows by 26 columns. Lists, data tables, kanban cards and record details show its sheets' names. Writes go through the sheet operations endpoint (see **Writing a Sheet Field**).

:::details Sheet limits

- `maxCells` defaults to 50,000 (at most 200,000), `maxBytes` to 5 MB (at most 10 MB). A batch that would cross either is refused whole.
- A form cannot ask for a sheet field.

:::

<!-- sovrium:options SheetFieldSchema -->

## `color`

```yaml
- { id: 7, name: brand_color, type: color, required: true, default: '#3B82F6' }
```

`default` must be `#` and six hex digits. `#3BF` and `red` are refused when the config is decoded.

<!-- sovrium:options ColorFieldSchema -->

## `code`

```yaml
- { id: 8, name: snippet, type: code, language: typescript, lineNumbers: true, tabSize: 2 }
```

`language` turns on highlighting for `javascript`, `typescript`, `yaml`, `json`, `python` and `sql`. Any other string is accepted, without highlighting. Without `tabSize`, the editor indents by two spaces.

Double-clicking a `code` cell in a grid opens the same editor, with the same options. Enter inserts a newline, and Tab commits the cell.

To show the editor read-only, set `readOnly` on the form field, not on the column.

<!-- sovrium:options CodeFieldSchema -->

## `geolocation`

Latitude and longitude, with no options beyond the base ones.

```yaml
- { id: 9, name: office_location, type: geolocation, required: true }
```

<!-- sovrium:options GeolocationFieldSchema -->
