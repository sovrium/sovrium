# Route Values in Data

> Use a `:segment` of the page's path in a filter, an endpoint or any text, and make one page browse every table with `$param.table`.

Use when the person asks: "/projects/42 should list project 42's tasks", "one page that can show any table", "put the bucket name in the page title", "filter by the signed-in person".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: project, type: single-line-text },
      ]
pages:
  - name: project-tasks
    path: /projects/:project
    meta: { title: 'Tasks of $param.project' }
    components:
      - type: table
        dataSource:
          { table: tasks, filter: [{ field: project, operator: eq, value: $param.project }] }
  - name: records
    path: /records/:table
    components:
      - type: table
        dataSource: { table: $param.table } # a name matching no table answers 404
        columnsFrom: table # one column per field the reader may read
        props: { aria-label: 'Records $param.table' }
```

## Constraints

- `$param.<name>` fills a filter value or any string on the page. `param: <name>` fills an endpoint's `:name` placeholder, as in `endpoint: /api/tables/:group/records` with `param: group`.
- Values resolve on the server. A value filled into an endpoint, from the route, the query or a record, is always one value and prints as text, even inside HTML.
- `$currentUser.*` in a filter resolves the same way, from the session. A visitor who is not signed in gets `401`. A spelling the engine does not resolve is refused by `sovrium validate`.
- Refused at startup, naming the reference and the path: a `$param.<name>` the `path` does not declare.
- A route or query value that begins an address (`href`, `src`, `srcset`, a form's `action`) is written only when it is a web address or a path on this site; otherwise the address is left empty. Write another scheme yourself: `href: mailto:$param.contact`.
- Refused at `sovrium validate`, `start` and `build`: a filled value inside a `<script>` or `<style>`, a `style` or `on…` attribute, `srcdoc`, a tag or attribute name, or an SVG animation value. Put it in a data attribute (`data-step="$param.step"`) instead.
- Refused at startup: `columnsFrom` with `columns`, or without `dataSource.table`.
- A shared **System Sources** entry cannot use `$param`. `$query.*` does not reach a page's title.

## Prove it live

`/projects/alpha` lists only tasks whose project is alpha, under the tab title "Tasks of alpha"; `/records/nope` answers `404`.
