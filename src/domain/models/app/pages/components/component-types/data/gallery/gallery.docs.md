# Galleries

> The `gallery` component: one card per record in a responsive grid of even rows or a masonry wall, with a cover image and the fields you place on it.

Use when the person asks: "show the products as cards with their photo", "a portfolio wall of our projects", "make the latest article bigger", "open the product page when I click a card".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: products
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: status, type: single-select, options: [New, In stock] }
      - { id: 3, name: photo, type: single-attachment }
pages:
  - name: products
    path: /products
    components:
      - type: gallery
        dataSource: { table: products, limit: 12 } # the first 12 in sort order
        gridColumns: { mobile: 1, md: 2, lg: 3 }
        layout: grid
        featured: first # the first card larger, from md up
        emptyMessage: No product yet
        galleryCard:
          coverImage: '$record.photo'
          aspectRatio: '4:3'
          loading: eager # fetch covers with the page, for a gallery at the top
          onClick: { type: navigate, path: '/products/$record.id' }
          children:
            - { type: text, element: h3, content: '$record.name' }
            - { type: badge, content: '$record.status' }
```

<!-- sovrium:options type:gallery depth=3 -->

## Constraints on the grid

- `gridColumns` sets the columns per breakpoint (1 to 6). `layout` is `grid` (even rows) or `masonry`.
- Filtering, sorting and paging belong to the `dataSource`.
- `featured: first` applies to `layout: grid` only. The featured card carries `data-featured`, so a title can follow it with `md:group-data-featured:text-2xl`.
- Bound to a view with a `groupBy`, a gallery draws a header per group with its card count; only the first grouping level is drawn.
- `dataSource.mine` joins the reader's own related row onto each card, toggled by a `crud` `operation: toggle` button, as on a list.
- `classes.parts` styles the `grid`, `card`, `cover` and `body` parts. Style the card's children on their own `props.className`.
- The same cards on one walkable track: **Carousels**.
- Reference: shadcn/ui Card.

## Constraints on the card

- `coverImage` shows the first image in an attachment field. A file that is not an image (a PDF, a Word document) is never a cover; a text field used as an image shows only an `http`/`https` address or a path on this site.
- A card holds `text`, `badge`, `avatar`, `image` and `qr-code` children, inside a `flex` or a `grid` if you like. `hoverOverlay: { children }` draws over the card on hover.
- `$record.<field>` reads from the card's record, and so does a template placed with `$ref`.
- Refused by `sovrium validate`: a list, a table, a chart or any other data component in `galleryCard.children`. Link to a page that shows it. One a template brings in, or one in `hoverOverlay.children`, is left out with a warning naming where it is placed, and refused from 0.52.0.
- `visibility.record` on a child is read against each card's record. Every other gate (`roles`, `when`, `capability`) is judged once for the reader: a child it excludes is on no card.
- `onClick` takes `{ type: navigate, path }` (the card becomes a link) or `{ action: openSheet, component }`. Refused: any other `onClick`; put richer actions in the sheet's footer. A path to another site or a script draws no link.

## Prove it live

Open `/products`: three cards a row on a wide screen, the first one larger, each with its photo, name and status.
