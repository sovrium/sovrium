# System Rows in a Template

> Draw any layout once per row of a platform endpoint, such as a card per role, with `$record.*` filled in on the server as the reader.

Use when the person asks: "a card for each role", "lay out the runs as cards, not a table", "show the signed-in person's own record from a session webhook", "why does my row template say it could not be loaded?".

## Operation

No operation ships for this yet: edit the config below.

## Config

Give a layout component the source and one child; the child is drawn once per row:

```yaml
pages:
  - name: roles
    path: /roles
    components:
      - type: container
        props: { id: role-cards }
        dataSource: { system: { endpoint: /api/admin/roles, rowsKey: roles, idKey: name } }
        children:
          - {
              type: text,
              props: { data-testid: 'role-card-$record.name' },
              content: 'Role: $record.name',
            }
```

## Constraints

- The server reads the endpoint with the visitor's own credentials, so a row they may not see never reaches them. An endpoint they cannot read shows the empty state.
- A page whose record comes from a session webhook renders for a signed-in visitor who arrives from another site's link. Another site's script or frame never receives that record.
- A page another site loads ahead of a click (a prefetch or a prerender) does not run its session reads; the page is read as the reader's once she follows the link.
- A read that fails (a server error, a dropped connection, an endpoint that does not answer in time) shows that the data could not be loaded, with a Retry link. The rest of the page still draws.
- A read slower than the page arrives without its rows, loading, and asks again once the page has loaded. A section still loading after its last try says it could not be loaded, with Retry.
- A form inside the template is refused at startup: a system row has no table to write to. Put the form on its own page.
- `pollIntervalMs` is refused on these rows; they are drawn again after a write, never on an interval.

## Prove it live

Open `/roles` as an admin: one card per role, such as `role-card-admin`; a reader the endpoint refuses sees the empty state.
