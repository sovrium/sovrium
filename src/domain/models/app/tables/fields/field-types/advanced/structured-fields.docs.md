# Structured Fields

> Six field types holding a value with more shape than a string or a number: nested data, lists, spreadsheets, colours, source code and coordinates.

Use when the person asks: "keep a list of tags as text", "store each store's GPS position", "pick a brand colour per client", "a spreadsheet inside each record", "store a code snippet with highlighting".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
- { id: 1, name: metadata, type: json } # any value: the shape is not checked
- { id: 2, name: tags, type: array, itemType: string, maxItems: 10 }
- { id: 3, name: workbook, type: sheet, maxCells: 50000 } # edited by a spreadsheet component
- { id: 4, name: brand_color, type: color, default: '#3B82F6' }
- { id: 5, name: snippet, type: code, language: typescript, lineNumbers: true, tabSize: 2 }
- { id: 6, name: office_location, type: geolocation } # latitude and longitude
```

### `json`

<!-- sovrium:options JsonFieldSchema -->

### `array`

<!-- sovrium:options ArrayFieldSchema -->

### `sheet`

<!-- sovrium:options SheetFieldSchema -->

### `color`

<!-- sovrium:options ColorFieldSchema -->

### `code`

<!-- sovrium:options CodeFieldSchema -->

### `geolocation`

<!-- sovrium:options GeolocationFieldSchema -->

## Constraints

- `json`'s `schema` validates nothing: any shape is accepted. Check it in an automation if it matters.
- Refused in `json`, `array`, `multi-select` and the AI fields that hold JSON (`ai-extract`, `ai-tag`, `ai-sentiment`), whichever road writes the record: a value listing about two thousand objects or more keyed by high whole numbers alone (`{"999":0}`), counted over the whole write. Send it in smaller parts. On SQLite, one already stored reads as its text, the record's other fields as usual.
- `array` enforces `itemType` and `maxItems`; without `itemType` the list holds text. `itemType` is `text` (`string`, `varchar`), `integer` (`int`), `bigint`, `smallint`, `decimal` (`numeric`, `number`), `float` (`double`), `real`, `boolean` (`bool`), `date`, `datetime` (`timestamp`), `time`, `uuid` or `json` (`jsonb`). Refused at validation, by name: any other.
- On SQLite every array is stored as JSON text, so the same config works on both engines.
- A new record's `sheet` is one empty `Sheet1` of 1000 rows by 26 columns. Lists, data tables, kanban cards and record details show its sheets' names. Writes go through the sheet operations endpoint (**Writing a Sheet Field**).
- `sheet` `maxCells` defaults to 50,000 (at most 200,000), `maxBytes` to 5 MB (at most 10 MB). Refused whole: a batch crossing either. A form cannot ask for a sheet field.
- Refused at decode: a `color` `default` that is not `#` and six hex digits (`#3BF`, `red`). Write `#3BBBFF`.
- `code` `language` highlights `javascript`, `typescript`, `yaml`, `json`, `python` and `sql`; any other string is accepted, without highlighting. Without `tabSize` the editor indents by two spaces.
- Double-clicking a `code` cell in a grid opens the same editor: Enter inserts a newline, Tab commits the cell. For a read-only editor, set `readOnly` on the form field, not on the column.
- A `barcode` is a media field: **Attachment & Media Fields**.

## Prove it live

`sovrium validate app.yaml` passes; changing the colour default to `red` makes it refuse `brand_color`.
