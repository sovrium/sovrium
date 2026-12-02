# Runtime Data Customization

> What a reader can change about what she sees without a developer changing the config, for the length of a visit, and the boundary that stops it from widening access.

Readers search, filter and sort what a page shows. It lasts for the visit: nothing is stored, and a reload shows the component as configured. The controls send the same query a script would:

```
GET /api/tables/deals/records?q=nord&filter=stage:won&sort=amount:desc
```

## What a reader can change

| What a reader can do | How long it lasts                                                              |
| -------------------- | ------------------------------------------------------------------------------ |
| Search               | The visit; it narrows what the binding (the view or the table) already returns |
| Filter               | The visit; conditions stack on top of the view's filters or the binding's own  |
| Sort                 | The visit; a header click reorders the rows                                    |

A lasting way of looking at a table (a filter, a sort, a grouping, a set of fields) is one of the table's `views`, declared in the config and the same for everyone. Readers do not save views or keep column widths. See **Views**.

## Moving data in and out

Readers can export a table or a selection to CSV, import a CSV through a mapping wizard, and paste from a spreadsheet with a preview first. See **Records Import and Export**.

## Narrowing never widens access

Every filter, export, import and paste runs through the table and field permissions of the Records API. A reader reaches only the rows and fields she could already read or write. A record she may not read answers `404`, CSV export included. See **Table Permissions**.
