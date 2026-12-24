# Runtime Data Customization

> What a reader can change about what she sees for one visit, without a config change, and the boundary that stops it from widening her access.

Use when the person asks: "can people filter the list themselves", "let readers search the table", "will my sort be remembered", "can a reader see more by filtering".

## Operation

Nothing to call: readers search, filter and sort what a page shows. The controls send the same query a script would:

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/deals/records?q=nord&filter=stage:won&sort=amount:desc"
```

A lasting way of looking at a table (a filter, a sort, a grouping, a set of fields) is one of the table's `views`, declared in the config and the same for everyone (**Views**).

## Constraints

- It lasts for the visit: nothing is stored, and a reload shows the component as configured.
- Search narrows what the binding (the view or the table) already returns. Filter conditions stack on top of the view's filters or the binding's own. A header click reorders the rows.
- Readers do not save views or keep column widths.
- Readers can export a table or a selection to CSV, import a CSV through a mapping wizard, and paste from a spreadsheet with a preview first (**Records Import and Export**).
- Every filter, export, import and paste runs through the table and field permissions of the records API. A reader reaches only the rows and fields she could already read or write. A record she may not read answers `404`, CSV export included (**Table Permissions**).

## Prove it live

As a reader, filter a grid by `stage` and reload the page: the grid is back to its configured rows.
