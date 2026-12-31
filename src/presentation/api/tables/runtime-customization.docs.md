# Runtime Data Customization

> What a reader can change about what she sees without a config change, what is kept for her next visit, and the boundary that stops it from widening her access.

Use when the person asks: "can people filter the list themselves", "let readers search the table", "will my sort be remembered", "can a reader see more by filtering".

## Operation

Nothing to call: readers search, filter and sort what a page shows. The controls send the same query a script would:

```bash
curl -b cookies.txt "http://localhost:3000/api/tables/deals/records?q=nord&filter=stage:won&sort=amount:desc"
```

A lasting way of looking at a table (a filter, a sort, a grouping, a set of fields) is one of the table's `views`, declared in the config and the same for everyone (**Views**).

## Constraints

- Kept for a signed-in reader, for her alone and on any device: a grid's shown columns, their order and widths, its row height, grouping, header sort and page size (**Searching and Paging a Grid**), and the conditions of a filter bar (**Filter Bars**). **Reset view** and **Reset filters** bring back what the page is configured with.
- Lasts for the visit: a search, a grid's own filters, and everything a visitor who is not signed in changes.
- Search narrows what the binding (the view or the table) already returns. Filter conditions stack on top of the view's filters or the binding's own. A header click reorders the rows.
- Readers do not save views of their own for others to open.
- Readers can export a table or a selection to CSV, import a CSV through a mapping wizard, and paste from a spreadsheet with a preview first (**Records Import and Export**).
- Every filter, export, import and paste runs through the table and field permissions of the records API. A reader reaches only the rows and fields she could already read or write. A record she may not read answers `404`, CSV export included (**Table Permissions**).

## Prove it live

Signed in, hide a column of a grid, search it and reload the page: the column is still hidden, and the search is gone.
