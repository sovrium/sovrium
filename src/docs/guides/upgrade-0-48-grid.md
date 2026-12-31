# Upgrade to 0.48: grid, board and control keys removed

> The grid, board, select and dictation keys Sovrium 0.48 removes: sortable and filterable columns, the board's save action, page sizes, the select's clear control and voice input settings.

Use when the person asks: "sortable is refused on my table column", "persistAction is refused on my kanban", "pageSizeOptions is refused since 0.48", "how long can a dictation last?".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: grids and boards

| Removed                                                   | Replace with                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `columns[].sortable`, `columns[].filterable` on a `table` | Nothing: the engine decides from the field type. A column sorts and filters unless its field is a `button`, `json`, `array`, `single-attachment`, `multiple-attachments`, `rich-text`, `geolocation`, `signature` or `sheet` field; over a system source, by the `sortKeys` the endpoint names. Delete the key. |
| `kanban` `drag.persistAction`                             | Nothing: a drop always saves the card's new column to the board's own table, writing its `kanbanGroupBy` field. Delete the key; run anything else after a drop with `drag.onDrop`.                                                                                                                              |
| `pagination.pageSizeOptions` on a `table`                 | Nothing: every numbered grid offers its own `pageSize` among 25, 50 and 100 rows per page. Delete the key.                                                                                                                                                                                                      |

## Upgrading from 0.47 to 0.48: controls

| Removed                                         | Replace with                                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `select` `clearable`                            | Nothing: a select draws its clear control once a value is chosen, unless its field is required. Delete the key.                                        |
| `voiceInput.quality` on an `ai-chat`            | Nothing: dictation always uses the fast tier, since the person waits for the transcript. The operator maps that tier to a model with `STT_MODEL_FAST`. |
| `voiceInput.maxDurationSeconds` on an `ai-chat` | Nothing: a dictation stops by itself after 300 seconds.                                                                                                |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`, and a grid column over a text field still sorts on a header click.
