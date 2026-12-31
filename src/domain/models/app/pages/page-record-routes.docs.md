# Record Detail Routes

> Serve one record at its own address, such as `/tasks/:id`, and what the page answers when it cannot show it.

Use when the person asks: "click a task to open its page", "each client should have a detail page", "show one invoice at its own link", "what happens if the task was deleted?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: description, type: long-text },
      ]
pages:
  - name: task
    path: /tasks/:id
    dataSource: { table: tasks, mode: single, param: id } # :id matches a column named id, else the record id
    components:
      - { type: text, element: h1, content: $record.title }
      - { type: text, content: $record.description }
```

## Constraints

- The segment matches the column named like `param`, else the record id. The record is read on the server as the visitor.
- `404`, the same page in every case: no matching record, a value no record could hold (`abc` for a number id, February 30th), a column she may not read, or a record she may not see.
- A page-level `dataSource` may name a read endpoint with `system` instead of `table` (**System Sources**).
- `503`, not cached: the endpoint errors, takes over 8 seconds or cannot be reached. The page keeps its sidebar and shows a Retry link.
- A section whose own read fails shows Retry in place; the rest of the page is drawn.
- In a `system` endpoint, a placeholder (`$record.<field>`, `$param.<name>`, `:name`) may stand only in a path segment after `/api/<area>/` or in a query value. Anywhere else the config is refused, naming it.
- A filled-in value is one value. One that cannot stand as a single path segment reads nothing: the page answers `404`.
- For one route per record generated in advance, with neighbours and slugs, use **Collection Pages** instead.

## Prove it live

`/tasks/1` shows the first task's title as its heading; `/tasks/abc` and `/tasks/999` answer `404`.

## Related use cases

- **Record Values on a Page**: nested values, repeats and owner-only buttons.
