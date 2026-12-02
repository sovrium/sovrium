# Galleries

> The `gallery` component (a responsive card grid over records, in a uniform grid or a masonry wall) and `carousel`, the same cards on one walkable track.

A `gallery` draws one card per record. `galleryCard` declares the card, `gridColumns` the columns per breakpoint (1 to 6), and `layout` a `grid` of even rows or a `masonry` wall. Reference: shadcn/ui Card.

```yaml
tables:
  - name: products
    fields:
      - { name: name, type: single-line-text }
      - { name: photo, type: single-attachment }
pages:
  - name: Products
    path: /products
    components:
      - type: gallery
        dataSource: { table: products, limit: 12 } # the first 12 in sort order
        gridColumns: { mobile: 1, md: 2, lg: 3 }
        layout: masonry
        galleryCard:
          coverImage: '$record.photo'
          aspectRatio: '4:3'
          children:
            - { type: text, element: h3, content: '$record.name' }
```

Filtering, sorting and paging belong to the `dataSource`. `emptyMessage` speaks when there is no record.

## The card

`coverImage` shows the first image in an attachment field. `children` are the components in the card body, and `hoverOverlay: { children }` draws over the card on hover. `onClick` takes `{ type: navigate, path }`, which makes the card a link, or `{ action: openSheet, component }`, which opens its record in a sheet on the page.

```yaml
- type: gallery
  dataSource: { table: products }
  galleryCard:
    coverImage: '$record.photo'
    loading: eager # fetch covers with the page, for a gallery at the top
    onClick: { type: navigate, path: '/products/$record.id' }
    children:
      - { type: text, element: h3, content: '$record.name' }
      - { type: badge, content: '$record.status' }
```

A card holds `text`, `badge`, `avatar`, `image` and `qr-code` children, inside a `flex` or a `grid` if you like. `$record.<field>` reads from the card's record.

A child of `children` or `hoverOverlay.children` may carry `visibility.record`, read against each card's record. Every other gate (`roles`, `when`, `capability`) is judged once for the reader: a child it excludes is on no card.

:::details When a card is refused or shows no cover

- A list, a table, a chart or any other data component in `galleryCard.children` is refused by `sovrium validate`. Link to a page that shows it instead.
- An `onClick` other than `navigate` or `openSheet` is refused. Put richer actions in the sheet's footer.
- A `navigate` path that points to another site or a script draws no link.
- A file that is not an image (a PDF, a Word document) is never a cover. A card whose files hold no image has no cover.
- A text field used as an image shows only an `http`/`https` address or a path on this site.

:::

## A featured first card

`featured: first` draws the first card larger, beside its cover, from the `md` breakpoint up: the latest essay, a flagship product. It applies to `layout: grid` only. The card carries `data-featured`, so a title can follow it with `md:group-data-featured:text-2xl`.

## Groups, and the reader's own row

Bound to a view with a `groupBy`, a gallery draws a header per group, with its card count. Only the first grouping level is drawn.

`dataSource.mine` joins the reader's own related row onto each card, such as her enrolment in a course. A button with a `crud` `operation: toggle` creates or deletes it, as on a list.

## Styling by part

`classes.parts` styles the `grid`, `card`, `cover` and `body` parts. Style the card's children on their own `props.className`.

<!-- sovrium:options type:gallery depth=3 -->

## `carousel`

The same cards on one track, walked with the arrow buttons or the keyboard. It takes the gallery's `dataSource`, `galleryCard` and `emptyMessage`. Reference: shadcn/ui Carousel.

```yaml
- type: carousel
  dataSource: { table: products }
  galleryCard:
    coverImage: '$record.photo'
    children:
      - { type: text, element: h3, content: '$record.name' }
```

:::details When a carousel is refused

- `layout`, `gridColumns` or `featured` on a `carousel` is refused. Use a `gallery` for a grid.
- `layout: carousel` on a `gallery` is refused. Write `type: carousel`.

:::

<!-- sovrium:options type:carousel depth=3 -->
