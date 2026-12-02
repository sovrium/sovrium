# System Sources

> Declare reusable read endpoints once and bind data components to them by name, instead of repeating raw REST paths across your config.

`systemSources` names platform read endpoints, such as automation runs or the audit log, so components bind to them by name instead of repeating the path.

```yaml
name: my-app
systemSources:
  - name: runs
    endpoint: /api/admin/automations/runs
  - name: failed-runs
    endpoint: /api/admin/automations/runs
    query:
      status: failed # same endpoint, a second source
```

A component binds with `dataSource.systemSource: failed-runs`. It reads exactly what the inline `dataSource.system` form would.

<!-- sovrium:options SystemSourceSchema depth=2 -->

Any data component accepts one: `table`, `list`, `gallery`, `kanban`, `event-calendar`, `chart`, `kpi` and `timeline`. See **Data Components**.

:::details When a catalogue is refused

`sovrium validate` refuses an empty `systemSources`, a duplicate `name`, and a reference to a name that is not declared.

:::

## Page size

A `limit` in `query` sets the page size for every component bound to the source, over the component's own `pagination.pageSize`.

```yaml
name: my-app
systemSources:
  - name: recent-runs
    endpoint: /api/admin/automations/runs
    query:
      limit: '5'
```

## An arbitrary row template

Give a layout component the source and one child, and the child is drawn once per row with `$record.*` filled in:

```yaml
name: my-app
pages:
  - name: Roles
    path: /roles
    components:
      - type: container
        props: { id: role-cards }
        dataSource:
          system: { endpoint: /api/admin/roles, rowsKey: roles, idKey: name }
        children:
          - type: text
            props: { data-testid: 'role-card-$record.name' }
            content: 'Role: $record.name'
```

The server reads the endpoint with the visitor's own credentials, so a row they may not see never reaches them. An endpoint they cannot read shows the empty state.

:::details When a system read shows an error or is refused

- A read that fails (a server error, a dropped connection, more than 8 seconds) shows that the data could not be loaded, with a Retry link. The rest of the page still draws.
- A form inside the template is refused at startup: a system row has no table to write to. Put the form on its own page.

:::

## An approval inbox

`GET /api/automations/approvals` lists only the approval requests the signed-in person may resolve. Bound to a table, it is each approver's inbox:

```yaml
name: my-app
pages:
  - name: Approvals
    path: /approvals
    components:
      - type: table
        props: { id: approvals-inbox }
        dataSource:
          system:
            endpoint: /api/automations/approvals
            rowsKey: approvals
            idKey: approvalId
            query: { status: pending }
        columns:
          - field: message
            label: Request
          - field: automationName
            label: Workflow
          - type: actions
            actions:
              - label: Approve
                action:
                  type: fetch
                  method: POST
                  url: /api/automations/runs/$record.runId/approvals/$record.approvalId/approve
                  onSuccess: { type: toast, message: Approved }
              - label: Reject
                action:
                  type: fetch
                  method: POST
                  url: /api/automations/runs/$record.runId/approvals/$record.approvalId/reject
                  onSuccess: { type: toast, message: Rejected }
        emptyMessage: Nothing waiting for you
```

The grid reads itself again once a request is decided from it, so the row leaves it. `status: approved` or `rejected` lists decided requests instead.

## Cursor feeds

Automation runs, the audit log and agent conversations page by cursor and report no total. A grid bound to one shows a **Load more** control that appends rows below, and no total, even with `pagination` declared. `pageSize` still sets each request's size.

Changing the search, sort or a filter restarts the feed from the top.

## Refreshing a system read

Give an inline `system` read a `pollIntervalMs` (1,000 to 300,000) to re-read the endpoint on that interval. A read without it is read once.

```yaml
dataSource:
  system:
    endpoint: /api/admin/automations/runs
    pollIntervalMs: 5000
```

`kpi` cards polling one endpoint share one request; see `sovrium docs data-components/data-components-kpis`.

:::details When `pollIntervalMs` is refused

`pollIntervalMs` is refused on rows the server draws: a `container` with a `dataSource`, or a `list` drawn through `children`. Draw the rows as a list with `listDisplay.itemTemplate` to have them re-read, or delete `pollIntervalMs`.

:::

## Related reading

- **Data Binding**: the `dataSource` module, table binding, and the inline `system` form.
- **Data Components**: the components that consume a source.
- **Pages Overview**: where a bound component sits in the page tree.
- **API Reference**: the endpoints a system source can read.
