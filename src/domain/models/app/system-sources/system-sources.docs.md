# System Sources

> Declare reusable read endpoints once and bind data components to them by name, instead of repeating raw REST paths across your config.

Use when the person asks: "show the failed automation runs on a page", "list the audit log in a table", "reuse the same runs list on several pages", "refresh the runs every few seconds".

## Operation

No operation ships for this yet: edit the config below.

## Config

`systemSources` names platform read endpoints, such as automation runs or the audit log, so components bind to them by name:

```yaml
systemSources:
  - { name: failed-runs, endpoint: /api/admin/automations/runs, query: { status: failed } }
  - { name: recent-runs, endpoint: /api/admin/automations/runs, query: { limit: '5' } }
pages:
  - name: runs
    path: /runs
    components:
      - { type: table, dataSource: { systemSource: failed-runs } }
```

A component bound with `dataSource.systemSource` reads exactly what the inline `dataSource.system` form would. An inline read refreshes on a timer with `pollIntervalMs`, for example `dataSource: { system: { endpoint: /api/admin/automations/runs, pollIntervalMs: 5000 } }`.

## Constraints

- Any data component accepts one: `table`, `list`, `gallery`, `kanban`, `event-calendar`, `chart`, `kpi` and `timeline`.
- `sovrium validate` refuses an empty `systemSources`, a duplicate `name`, and a reference to a name that is not declared.
- A `limit` in `query` sets the page size for every component bound to the source, over the component's own `pagination.pageSize`.
- The server reads the endpoint with the visitor's own credentials, so a row they may not see never reaches them. An endpoint they cannot read shows the empty state.
- Automation runs, the audit log and agent conversations page by cursor and report no total. A grid bound to one shows a **Load more** control that appends rows below, and no total, even with `pagination` declared. `pageSize` still sets each request's size.
- Changing the search, sort or a filter of a cursor feed restarts it from the top.
- `pollIntervalMs` (1,000 to 300,000) re-reads the endpoint on that interval. A read without it is read once. `kpi` cards polling one endpoint share one request.
- `pollIntervalMs` is refused on rows the server draws: a `container` with a `dataSource`, or a `list` drawn through `children`. Draw the rows as a list with `listDisplay.itemTemplate` to have them re-read, or delete `pollIntervalMs`.

## Prove it live

Open `/runs` as an admin after a run failed: the table lists it, and **Load more** appends older failed runs.

<!-- sovrium:options SystemSourceSchema depth=2 -->
