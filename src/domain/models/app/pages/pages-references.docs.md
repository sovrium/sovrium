# Page References

> The values a page's text can name (`$record`, `$vars`, `$currentUser`, `$t:`, `$session`, `$frontmatter`, `$design.colors`) and how each record value prints.

Use when the person asks: "show the invoice number and due date on the page", "print the amount as euros", "show Yes instead of true", "why does the page show an id instead of the client's name?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: due_on, type: date }
      - { id: 3, name: total, type: currency, currency: EUR }
pages:
  - name: invoice
    path: /invoices/:id
    dataSource: { table: invoices, mode: single, param: id }
    components:
      - type: text
        content: 'Invoice $record.number, due $record.due_on, total $record.total' # Mar 14, 2025 and €1,250.50
```

## Constraints

- `$record.<field>`: a field of the bound record. `$vars.<key>`: a variable of the page's `vars`. `$currentUser.<path>`: the signed-in person, per request (**The Signed-In Person on a Page**). `$t:<key>`: a translation, else the key itself.
- `$session.<field>`: the signed-in person, filled in the browser. `$frontmatter.<key>`: a markdown page's frontmatter. `$design.colors.<name>`: a colour `design.colors` declares.
- Refused by `sovrium validate`, `start` and `build`: a `$design.colors.<name>` the design does not declare. Declare the colour under `design.colors`, or name one it declares.
- `$record.<field>.raw` prints the stored value (`12.5`, `true`) and may end each member of a fallback chain: `$record.paid_at.raw|$record.issued_on.raw`.

## Constraints on printed values

- In text, a confirm's title and message, a `description-list` detail, `meta.title` and `meta.description`, a value prints by its field type, in the page's language.
- `date`: `Mar 14, 2025`. `datetime`, `created-at`, `updated-at`: `Mar 20, 2025 at 02:05 PM`. `currency`: `€1,250.50`. `percentage`: `12.5%`, with the field's `precision`. `checkbox`: `Yes` or `No`.
- `single-select`, `status`: the option's label. `multi-select`: the labels as the language writes a list (`Urgent, Needs review, and Legal hold`). `duration`: `1:30`, or with seconds when `displayFormat` is `h:mm:ss`.
- `relationship`: the linked record's display field, a to-many link's labels joined. `user` and `$record.<field>.name`: the person's name; nothing of the account for a reader the field is hidden from. Every other type (`number`, `integer` included): the stored value.
- A linked record the reader may not read, or a relationship with no `displayField`, prints its stored id.
- Stored form kept (`2025-03-14`): props (`href`, `src`), attributes inside HTML `content`, an action's `path`, `url` and `inputData`, a form field's `defaultValue`, filters, other `meta` values.
- Times print in the operator's zone (`SOVRIUM_TIMEZONE`, else UTC) or the `timeZone` a `datetime` field declares. `local` prints in each reader's zone in text, in the operator's zone in `meta` and confirms.

## Constraints on addresses

- A value that begins an `href`, `src`, `action` or `formaction` in HTML `content`, or a component's own address property (a link's `href`, an image's `src` or `srcDark`, a video's `poster`), is written only when it is a web address or a path on this site; otherwise the property is left out.
- After a path of the app's own (`/members/$record.slug`), the value is written as is. To link a stored e-mail address, write `href: mailto:$record.email`.
- The same rule holds for `$collection.previous`, `.next` and `.resume`, `$signing`, `$invitation`, and the copies a `repeat` draws.

## Prove it live

`/invoices/1` reads "Invoice F-0001, due Mar 14, 2025, total €1,250.50", not the stored `2025-03-14` and `1250.5`.
