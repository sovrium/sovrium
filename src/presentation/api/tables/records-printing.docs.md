# Printing Records

> Print a table or view from a document laid out for paper, a row or a block per record, or save it as a PDF.

Use when the person asks: "print the price list", "a PDF of every survey response, one per page", "print this view in landscape", "a button to print the orders".

## Operation

No operation ships for this yet: put an `openPrint` button on a page. It opens a print document of the table or view in a new tab, served by `GET /api/tables/:tableId/print`; the browser's dialog previews it, prints it, or saves it as a PDF. Every set-up key is what the document opens with; the reader can change each before printing.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: products
    fields:
      [
        { id: 1, name: name, type: single-line-text },
        { id: 2, name: price, type: currency, currency: EUR },
      ]
    permissions: { read: [admin, member], export: [admin, member] }
pages:
  - name: prices
    path: /prices
    components:
      - type: button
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

## Constraints on the document

- `onePerPage: true` starts each record on a new page, in the `records` layout only; on `table` it is refused at load, as are a `view` written as a query and a print row inside a sub-menu or a menubar.
- It prints the reader's own export of the view: its filters, sort and fields, with her permissions and masks. Values read as on a page: currencies, dates, option labels, and names for links and people.
- At most 2,000 rows and 8 MiB; the document then says "The first 2,000 of 3,412 rows are printed. Narrow the view to print the rest." A cell over 1 MiB is cut with "… (the rest is not printed)".
- No image, colour or font is printed. Rich text keeps emphasis and drops images.
- Paper size and orientation hold in Chromium and Firefox; elsewhere the dialog's choice wins. Page numbers print in Chromium only.
- A `title` prints only when an `openPrint` action of the app declares it for that table. Words follow the page's language; rename them under `sovrium.print.<key>`.

## Constraints on access

- The button shows to readers the table's `read` and `export` permissions and the view's grant admit. Roles from record assignments are not read for the button, so it may be missing for a reader they admit.
- The route answers `401` with no session (on an app with sign-in), and `404` to a reader `export` leaves out, who may not read the table or view, or who names an unknown view.
- An unknown key, a malformed `view`, or a `view` given twice answers `404`. A set-up value outside its list falls back to its default. Tracking keys such as `utm_source` and `fbclid` are ignored.

## Prove it live

Signed in on `/prices`, the button opens a new tab whose print preview is landscape on letter paper with one row per product. To print the page as seen, use **Printing the Page**.
