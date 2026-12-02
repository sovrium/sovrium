# Printing Records

> Printing a view from a document laid out for paper, and printing the page as the reader sees it.

`openPrint` opens a print document of a table or view in a new tab. The browser's print dialog previews it, prints it, or saves it as a PDF.

```yaml
type: button
content: Print the responses
action: { action: openPrint, table: responses, view: everyone, layout: records, onePerPage: true }
```

Every set-up key is what the document opens with; the reader can change each before printing.

```yaml
type: button
content: Print the price list
action:
  action: openPrint
  table: products
  layout: table # a row per record; records prints a block per record
  paper: letter # a4 (default), letter, legal, a3, a5
  orientation: landscape # default: landscape for table, portrait for records
  margins: narrow # normal 0.75 in, narrow 0.25 in, wide 1 in
  scale: 85 # 100, 85 or 70 percent
  gridlines: false # on by default
  pageNumbers: true
  title: Price list # a $t: key works; defaults to the view's or table's name
```

`onePerPage: true` starts each record on a new page, in the `records` layout only.

The document prints the reader's own export of the view: its filters, sort and fields, with her permissions and masks. Values read as on a page: currencies, dates, option labels, and names for links and people.

:::details Print refusals and limits

- Refused at load: `onePerPage` on the `table` layout, a `view` written as a query, and a print row inside a sub-menu or a menubar.
- The button shows to readers the table's `read` and `export` permissions and the view's grant admit. Roles from record assignments are not read for the button, so it may be missing for a reader they admit.
- `GET /api/tables/:tableId/print` answers `401` with no session (on an app with sign-in), and `404` to a reader `export` leaves out, who may not read the table or view, or who names an unknown view.
- At most 2,000 rows and 8 MiB. The document then says so: "The first 2,000 of 3,412 rows are printed. Narrow the view to print the rest." A cell over 1 MiB is cut with "… (the rest is not printed)".
- Paper size and orientation hold in Chromium and Firefox; elsewhere the dialog's choice wins. Page numbers print in Chromium only.
- An unknown key, a malformed `view`, or a `view` given twice answers `404`. A set-up value outside its list falls back to its default. Tracking keys such as `utm_source` and `fbclid` are ignored.
- A `title` prints only when an `openPrint` action of the app declares it for that table.
- No image, colour or font is printed. Rich text keeps emphasis and drops images.
- Words follow the page's language; rename them under `sovrium.print.<key>`.

:::

## Printing the page

`{ type: print }` prints the page as the reader sees it, charts included. The print dialog's Save as PDF downloads it.

```yaml
type: button
content: Download PDF
action: { type: print, orientation: landscape }
```

It takes `paper`, `orientation` and `margins` as above. Left out, the dialog's choices apply. On paper, navigation, buttons, toasts and dialogs are left off, and charts keep their colours. To print every row of a view, use `openPrint`.

`visibility: { media: print }` shows a component on paper only, and `visibility: { media: screen }` on screen only.

:::details Page print limits

- The button waits for charts to finish drawing. After ten seconds still loading, nothing prints and the reader sees "Some parts of the page are still loading. Try again in a moment." (rename under `sovrium.print.notReady`). Ctrl+P does not wait.
- A table or list prints only the page of rows it shows.
- It runs on a button and on a top-level row of a `dropdown-menu` or `context-menu`. Anywhere else, such as a table action column, a row click or a sub-menu, the config is refused at load.
- `media` does not grant access: a component hidden from a reader on screen stays hidden on paper.

:::
