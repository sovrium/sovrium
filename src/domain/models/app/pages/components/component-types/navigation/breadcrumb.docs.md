# Breadcrumbs

> The `breadcrumb` component: a trail of links to the pages above this one, written out or derived from the page path.

Use when the person asks: "show where I am in the app", "add a Home > Clients > Acme trail", "name the record in the trail instead of its id", "fold the trail on phones".

## Operation

No operation ships for this yet: edit the config below.

## Config

Write the trail with `breadcrumbItems`, or let `derive: path` make one crumb per path segment, each linking to its own prefix. Reference: shadcn/ui Breadcrumb.

```yaml
tables:
  - name: orders
    fields: [{ id: 1, name: title, type: single-line-text }]
pages:
  - name: clients
    path: /clients
    components:
      - type: breadcrumb
        separator: '›' # / by default
        maxItems: 4 # the first crumb, an ellipsis, then the last three
        collapse: menu # the ellipsis opens a menu of the hidden crumbs
        breadcrumbItems:
          - { label: Home, href: / }
          - { label: Clients } # the current page: no href
  - name: order
    path: /orders/:id
    dataSource: { table: orders }
    components:
      - type: breadcrumb
        derive: path
        home: { label: $app.label } # a first crumb back to the app root
        labels: { orders: Orders }
        currentLabel: $record.title # Orders / 42 becomes Orders / Spring order for Acme
```

<!-- sovrium:options type:breadcrumb depth=3 -->

## Constraints on a derived trail

- At `/data/tables/customers` with `labels: { data: Data, tables: Tables }` it reads **My app › Data › Tables › customers**. A segment without a label shows as written. `home` always links to the app root.
- A prefix that is not a page: list its segment, as it appears in the URL, in `unlinked` to show it as plain text. `unlinked: [runs]` at `/automations/runs/42` reads **Automations › Run › 42**, with only `Automations` linked.
- `currentLabel` names the last segment. A relationship field prints the linked record's display field. `currentLabel: $param.table` prints a table's plural label, so `/records/invoice_lines` ends on **Invoice lines**.
- Under a catch-all such as `/templates/:path*`, everything captured is one crumb: `/templates/emails/welcome/body.html` reads **Templates › body.html**. `labels` and `unlinked` apply only before the catch-all.
- Refused at startup: `breadcrumbItems` with `derive`. Choose one.
- Refused: `labels`, `unlinked` or `home` without `derive`. On a written trail, leave `href` off an item to unlink it, and write the first item yourself.

## Constraints on display

- On a written trail, `currentLabel` adds a last, unlinked crumb.
- On a screen narrower than 768 px, a trail of more than three crumbs keeps one line: the first crumb, an ellipsis (a menu with `collapse: menu`) and the current page.
- A current page too long for the line ends in an ellipsis and shows its full name on hover.
- With `collapse: menu`, the menu lists every crumb the reader's screen hides: on a phone, every crumb between the first and the current page; from 768 px, the crumbs `maxItems` hid. A trail that fits the screen loads no menu.

## Prove it live

Open `/orders/42`: the trail reads your app name › Orders › the order's title, and only the current crumb is not a link.
