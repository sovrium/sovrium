# Breadcrumbs

> The `breadcrumb` component: a trail of links to the pages above this one, written out or derived from the page path.

A `breadcrumb` shows where the reader is and links to each level above. Write the trail, or let Sovrium build it from the page path. Reference: shadcn/ui Breadcrumb.

```yaml
- type: breadcrumb
  breadcrumbItems:
    - { label: Home, href: / }
    - { label: Contacts, href: /contacts }
    - { label: Ada Lovelace } # the current page: no href
```

A long trail can fold its middle crumbs:

```yaml
- type: breadcrumb
  separator: '›' # / by default
  maxItems: 4 # the first crumb, an ellipsis, then the last three
  collapse: menu # the ellipsis opens a menu of the hidden crumbs
  breadcrumbItems:
    - { label: Home, href: / }
    - { label: Clients, href: /clients }
    - { label: Acme, href: /clients/acme }
    - { label: Projects, href: /clients/acme/projects }
    - { label: Website redesign }
```

## A trail derived from the path

`derive: path` makes one crumb per path segment, each linking to its own prefix:

```yaml
- type: breadcrumb
  derive: path
  home: { label: $app.label } # a first crumb back to the app root
  labels:
    data: Data
    tables: Tables
```

At `/data/tables/customers` this reads **My app › Data › Tables › customers**. A segment without a label shows as written. `home` always links to the app root.

### A segment with no page

When a prefix is not a page, list its segment in `unlinked` to show it as plain text.

```yaml
- type: breadcrumb
  derive: path
  labels: { automations: Automations, runs: Run }
  unlinked: [runs] # the segment as it appears in the URL
```

At `/automations/runs/42` this reads **Automations › Run › 42**, with only `Automations` linked.

### Naming the current page

On a record page the last segment is an id. `currentLabel` names it instead:

```yaml
- type: breadcrumb
  derive: path
  currentLabel: $record.title # Orders / 42 becomes Orders / Spring order for Acme
```

A relationship field prints the linked record's display field. `currentLabel: $param.table` prints a table's plural label, so `/records/invoice_lines` ends on **Invoice lines**. On a written trail, `currentLabel` adds a last, unlinked crumb.

### A catch-all page

Under `/templates/:path*`, everything captured is one crumb: `/templates/emails/welcome/body.html` reads **Templates › body.html**. `labels` and `unlinked` apply only before the catch-all.

:::details When a breadcrumb is refused

- `breadcrumbItems` with `derive` is refused at startup. Choose one.
- `labels`, `unlinked` or `home` without `derive` is refused. On a written trail, leave `href` off an item to unlink it, and write the first item yourself.

:::

<!-- sovrium:options type:breadcrumb depth=3 -->
