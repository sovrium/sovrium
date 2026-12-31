# Data Gallery

> **Feature Area**: Pages - Gallery / Card Grid Component
> **Schema**: `src/domain/models/app/pages/components/index.ts#gallery`
> **E2E Specs**: `specs/pages/data-components/data-gallery.spec.ts`

---

## Overview

Sovrium pages can include gallery components that bind to table data and display records as a responsive card grid. Each card renders a configurable template with cover image, title, description, and click action. The gallery supports grid and masonry layouts, configurable columns per breakpoint, pagination styles, and hover overlays. The gallery is a page section component (`type: 'gallery'`) that composes existing schemas (DataSource, Action) with gallery-specific configuration for card layout and responsive columns.

**Competitive context**: Airtable's Gallery view, Notion's Gallery database view, and Webflow's CMS Collection grids all display records as visual cards. Sovrium's approach is fully configuration-driven with responsive breakpoint control and no custom code required.

---

## US-PAGES-DATA-COMPONENTS-DATA-GALLERY: Data Gallery

**As a** developer,
**I want to** add a configurable gallery component to a page,
**so that** I can display records as a responsive grid of visual cards with rich card templates, layout modes, pagination, aspect ratios, and hover interactions.

### Configuration

```yaml
pages:
  # Basic card grid
  - id: product-catalog
    name: product-catalog
    path: /products
    components:
      - type: gallery
        dataSource:
          table: products
          sort:
            - field: createdAt
              direction: desc
        gridColumns:
          mobile: 1
          sm: 2
          lg: 3
          xl: 4
        galleryCard:
          coverImage: '$record.image'
          children:
            - type: text
              content: '$record.name'
            - type: text
              props:
                className: text-gray-500
              content: '$record.price'
          onClick:
            type: navigate
            path: /products/$record.slug
        emptyMessage: No products found

  # Gallery with full options (layout, pagination, aspect ratio, hover overlay)
  - name: product-gallery
    path: /products/gallery
    components:
      - type: gallery
        dataSource:
          table: products
          pagination:
            pageSize: 12
            style: loadMore
        layout: grid
        gridColumns:
          mobile: 1
          sm: 2
          lg: 3
          xl: 4
        galleryCard:
          coverImage: '$record.image'
          aspectRatio: '4:3'
          children:
            - type: text
              content: '$record.name'
            - type: text
              content: '$record.price'
          onClick:
            type: navigate
            path: /products/$record.slug
            onSuccess:
              toast:
                message: Navigating to product
            onError:
              toast:
                message: Navigation failed
          hoverOverlay:
            children:
              - type: button
                content: Quick View
                action:
                  type: navigate
                  path: /products/$record.slug
        emptyMessage: No products match your filters
```

### Pagination

A gallery pages through `dataSource.pagination` — `{ pageSize, style }` — like
every other data-bound component. It has no `pagination` key of its own, and
declaring one is refused at validation rather than ignored.

| `style`    | The gallery draws                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `numbered` | A numbered pager below the cards. **The default.**                                                                                             |
| `loadMore` | A Load More button appending the next page to the grid.                                                                                        |
| `infinite` | The next page appended as the reader scrolls to the last card, a Load More button kept for the keyboard, and a polite count of what is loaded. |

Two properties hold whatever is declared, and both exist so that a paging choice
stays a choice about interaction rather than about which records a visitor can
see:

- **An omitted `style` means `numbered`, never "no control."** `pageSize` already
  narrows what the grid draws, so a style rendering nothing would strand the rest
  of the set behind no affordance at all.
- **`infinite` loses no record, whether or not the reader scrolls.** The next
  page is asked for only once the reader has scrolled, so a first page that
  already fits on screen stays as it is — and its Load More button still reaches
  the rest. `-014` pins that: no numbered pager, and every card reachable.

**Infinite scroll (`-036`).** One infinite-scroll part serves the grid, the gallery, the list and the
board: a sentinel after the last item driving the offset continuation `loadMore` uses, a focusable
Load more control kept for the keyboard, and a polite count of what is loaded.

`pageSize` gates what the grid **draws**, not what it fetches: the gallery
requests its records as one page and slices client-side, so a page size is a
display step rather than a query limit.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                                                                                                               | Status |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-GALLERY-001                 | `type: 'gallery'` is a valid component type in page components                                                                                                                                                                          | ✅     |
| APP-PAGES-GALLERY-002                 | `dataSource.table` binds the gallery to a table                                                                                                                                                                                         | ✅     |
| APP-PAGES-GALLERY-003                 | `card.children` supports component children with `$record.*` vars                                                                                                                                                                       | ✅     |
| APP-PAGES-GALLERY-004                 | `gridColumns` configures responsive grid columns per breakpoint                                                                                                                                                                         | ✅     |
| APP-PAGES-GALLERY-005                 | `card.coverImage` renders a cover image from a record field                                                                                                                                                                             | ✅     |
| APP-PAGES-GALLERY-006                 | `galleryCard.onClick: navigate` opens the path it names, filled from the card record, on card click                                                                                                                                     | ✅     |
| APP-PAGES-GALLERY-007                 | `layout: 'grid'` renders equal-height cards                                                                                                                                                                                             | ✅     |
| APP-PAGES-GALLERY-008                 | `layout: 'masonry'` renders variable-height cards                                                                                                                                                                                       | ✅     |
| APP-PAGES-GALLERY-009                 | `dataSource.pagination` controls pagination style                                                                                                                                                                                       | ✅     |
| APP-PAGES-GALLERY-010                 | `card.aspectRatio` sets the cover image aspect ratio                                                                                                                                                                                    | ✅     |
| APP-PAGES-GALLERY-011                 | `card.hoverOverlay` renders action buttons on card hover                                                                                                                                                                                | ✅     |
| APP-PAGES-GALLERY-012                 | `layout: carousel` on a `gallery` is refused at boot, naming `type: carousel`                                                                                                                                                           | ✅     |
| APP-PAGES-GALLERY-013                 | `style: numbered` renders a numbered pager reaching every record                                                                                                                                                                        | ✅     |
| APP-PAGES-GALLERY-014                 | `style: infinite` draws no numbered pager and loses no record                                                                                                                                                                           | ✅     |
| APP-PAGES-GALLERY-015                 | An omitted `pagination` draws every record and no pager                                                                                                                                                                                 | ✅     |
| APP-PAGES-GALLERY-016                 | In an app with auth, a gallery whose table a signed-out visitor may not read is withheld from the page (no skeleton, no empty message, no request for its rows), while a gallery on a table open to everyone still draws                | ✅     |
| APP-PAGES-GALLERY-REGRESSION-3        | An anonymous visitor meets no skeleton on a page holding a gallery whose table they may not read                                                                                                                                        | ✅     |
| APP-PAGES-GALLERY-017                 | An `avatar` in a gallery card's `children` draws that card's person, its own initials on each card, named by its type                                                                                                                   | ✅     |
| APP-PAGES-GALLERY-018                 | A `qr-code` in a gallery card's `children` encodes that card's record value, one symbol per card                                                                                                                                        | ✅     |
| APP-PAGES-GALLERY-019                 | A data component placed in a gallery card's `children` is refused at boot, naming `galleryCard.children` and the component type                                                                                                         | ✅     |
| APP-PAGES-GALLERY-REGRESSION-4        | A reader scans an asset register whose cards carry a holder and a scannable tag                                                                                                                                                         | [ ]    |
| APP-PAGES-GALLERY-020                 | A card whose `onClick` navigates holds a real link to the path it opens, and is stamped as a `card`                                                                                                                                     | ✅     |
| APP-PAGES-GALLERY-021                 | An attachment field named as `coverImage` shows that file, never its object text                                                                                                                                                        | ✅     |
| APP-PAGES-GALLERY-REGRESSION-5        | A reader opens an essay from its card on an index of covers                                                                                                                                                                             | [ ]    |
| APP-PAGES-GALLERY-022                 | A `qr-code` in a gallery card is drawn at the `size` it declares, as a board card's QR is                                                                                                                                               | ✅     |
| APP-PAGES-GALLERY-REGRESSION-6        | A reader prints asset labels whose gallery card QR codes keep their size                                                                                                                                                                | ✅     |
| APP-PAGES-GALLERY-023                 | A card or hover-overlay navigate path whose record value points off-site or at a script neither links nor navigates, while a path on this site does                                                                                     | ✅     |
| APP-PAGES-GALLERY-024                 | A card with `onClick: openSheet` opens that record in the named drawer, which stays closed until a card is clicked                                                                                                                      | ✅     |
| APP-PAGES-GALLERY-025                 | A card `onClick` other than `navigate` or `openSheet` is refused at boot, naming the card click                                                                                                                                         | ✅     |
| APP-PAGES-GALLERY-REGRESSION-7        | A reader opens people and resources from their cards, in a drawer or on this site only                                                                                                                                                  | ✅     |
| APP-PAGES-GALLERY-026                 | A cover filled from text is drawn only when it is a web address (`http(s)`, without credentials) or a path on this site; a script, an inline document, a scheme-less address on another site or a path escaping the site draws no cover | ✅     |
| APP-PAGES-GALLERY-REGRESSION-8        | An editor scans a photo desk and only ever sees covers from addresses a page may load                                                                                                                                                   | ✅     |
| APP-PAGES-GALLERY-027                 | An `image` in a gallery card whose `src` names an attachment field shows the file that field holds                                                                                                                                      | ✅     |
| APP-PAGES-GALLERY-REGRESSION-9        | A reader scans an index whose cards draw the stored cover of each essay in the card body                                                                                                                                                | ✅     |
| APP-PAGES-GALLERY-028                 | A gallery cover loads lazily by default, and eagerly when the card declares `loading: eager`                                                                                                                                            | ✅     |
| APP-PAGES-GALLERY-REGRESSION-10       | A reader browses the archive, whose covers load as they scroll, and a front page whose covers load at once                                                                                                                              | [ ]    |
| APP-PAGES-GALLERY-029                 | A `coverImage` naming an attachment field whose file is not an image (a PDF, a Word document) gives the card no cover and no broken image, as an empty attachment does; a card whose file is an image shows it                          | ✅     |
| APP-PAGES-GALLERY-030                 | An `image` in a gallery card whose `src` names an attachment field holding a file that is not an image draws no image; a card whose file is an image shows it                                                                           | ✅     |
| APP-PAGES-GALLERY-REGRESSION-11       | A booker scans a venue kit whose cards picture only the files that are images                                                                                                                                                           | ✅     |
| APP-PAGES-GALLERY-031                 | A gallery whose `dataSource.limit` is 3 draws three cards (the first three in its sort order), however many records the table holds                                                                                                     | ✅     |
| APP-PAGES-GALLERY-REGRESSION-12       | A reader meets the three newest essays on a bounded front page                                                                                                                                                                          | ✅     |
| APP-PAGES-GALLERY-032                 | `type: carousel` draws every bound record on one track that its own controls and the keyboard walk, with no `layout` key                                                                                                                | ✅     |
| APP-PAGES-GALLERY-033                 | A `carousel` bound to a table with no matching record shows its `emptyMessage`                                                                                                                                                          | ✅     |
| APP-PAGES-GALLERY-034                 | `layout` on a `carousel` is refused at boot, saying to drop the key                                                                                                                                                                     | ✅     |
| APP-PAGES-GALLERY-035                 | `gridColumns` and `featured` on a `carousel` are refused at boot, naming `type: gallery`                                                                                                                                                | ✅     |
| APP-PAGES-GALLERY-036                 | A gallery whose `dataSource.pagination.style` is `infinite` loads the next page of cards as the reader scrolls to the last one, keeps a Load more control for the keyboard, and announces how many cards are loaded                     | ✅     |
| APP-PAGES-GALLERY-INFINITE-REGRESSION | A shopper scrolls the whole shop in one view                                                                                                                                                                                            | [ ]    |
| APP-PAGES-GALLERY-REGRESSION-13       | A shopper walks a product track declared as `type: carousel`                                                                                                                                                                            | ✅     |
| APP-PAGES-GALLERY-037                 | Draw each gallery card as shadcn/ui's Card in its small size: the cover bleeds to the card's top edge and the card's children sit in its content, beside the names the card already had                                                 | ✅     |
| APP-PAGES-GALLERY-038                 | Paint a gallery card on the card surface, edged by a faint ring rather than a border                                                                                                                                                    | ✅     |
| APP-PAGES-GALLERY-039                 | Draw a gallery with no card as shadcn/ui's Empty, its `emptyMessage` as the Empty's title                                                                                                                                               | ✅     |
| APP-PAGES-GALLERY-040                 | A `flex` in a gallery card's `children` draws its own children, filled from that card's record and laid out side by side, as text placed directly in the card is                                                                        | ✅     |
| APP-PAGES-GALLERY-REGRESSION          | User can complete full gallery workflow                                                                                                                                                                                                 | ✅     |

**A card QR keeps its declared size (022).** A card QR that declares a `size` is drawn at that size, as on a board card (`APP-PAGES-KANBAN-030`).

**A refused read settles (016).** In an app with auth a signed-out visitor sees a table on a page only when its resolved read is `'all'`, and a component bound to a table the reader cannot read is withheld: the gallery never mounts for her, so it cannot sit on a skeleton, and neither its rows nor a request for them reach the browser. A second gallery on a table open to everyone is the control that the page rendered at all. (A KPI in the same situation keeps its label and a graceful value, per APP-PAGES-KPI-012.)

### On the shadcn/ui anatomy

Each card of a gallery is drawn as shadcn/ui's Card in its small size, and carries `data-slot="card"` beside `data-role="gallery-card"` (`-037`). A cover image is the card's first child and bleeds to its top edge, with no padding above it, as a Card drawn around a leading image does; the card's `children` sit in `card-content`. The card is painted on the card ground and edged by a ring in the foreground colour at a tenth of its strength, never a border (`-038`). A gallery with no card draws shadcn/ui's Empty — `empty`, holding the gallery's `emptyMessage` as its `empty-title` (`-039`).

The children of a card stay the author's: a gallery card has no title or description key, so the parts a shadcn/ui Card names `card-title` and `card-description` are whatever the author composes. Every key, the click and overlay behaviour, the paging and the `data-role` / `data-layout` markers stay.

### A gallery card holds record components (`-017` … `-019`)

The gallery's card slot follows the same rule as a kanban card (DEC-185): record components bound to the card's record render — an `avatar`, a `qr-code` — and a data component is refused at boot.

### A card is a link, and an attachment is a cover (`-020`, `-021`)

A card whose `onClick` navigates holds a real link to the resolved path, one a reader can open in a new tab and a crawler can follow, and is stamped `card` (`-020`). A `coverImage` naming an attachment field shows that file — the first one, for a field holding several — through the same address the records API gives a reader for it (`-021`).

### A file that is not an image gives no cover (`-028`, `-029`)

A card draws a picture only from an image file; a file of any other type gives the card no image at all, exactly as an empty attachment does — the card keeps its title and its other children (DEC-231). For a field holding several files, the cover is the first image among them, and none when none is an image — the board card's rule (`APP-PAGES-KANBAN-043`). An attachment is an image when the type recorded with it (`mimeType`, stored by `storeMetadata: true`) is an `image/*` type; with no recorded type, when its stored file name ends in an image extension. Any other file — a PDF, a Word document, an archive — is not a picture.

### A card click opens the record in a drawer, and stays on this site (`-023` … `-025`)

A gallery card takes exactly the board card's two verbs (the shared card-click schema): `navigate` and `openSheet`, the sheet opening on the card's record and staying closed until a card is clicked (`-024`), and anything else is refused at boot (`-025`).

A navigating card, and a hover-overlay button, keep only a path on this site, as a list item click does: any other filled path draws no link and navigates nowhere (`-023`). The board card and the calendar event carry the same rule (`APP-PAGES-KANBAN-034`, `APP-PAGES-CALENDAR-029`).

### A cover loads when the reader reaches it (`-027`)

A gallery's covers are deferred until they near the viewport, like every other image Sovrium draws
that is not a hero: a cover renders `loading="lazy"` by default, and `galleryCard.loading: eager`
fetches the covers with the page for a gallery that opens the screen.

### Promotion: `type: carousel` (`-032` … `-035`)

shadcn/ui ships the walkable track as its own component, **Carousel**, and Sovrium accepts the same
name. `type: carousel` is a gallery with `layout: carousel` without the key that selected it: it
takes the gallery's binding (`dataSource`, `autoSave`, `search`), its card template (`galleryCard`),
its `emptyMessage`, `responsive` and `visibility`. It refuses the three keys that only mean
something on a grid: `layout`, because a carousel is always one track, and `gridColumns` and
`featured`, which stay on `type: gallery`.

```yaml
- type: carousel
  dataSource: { table: products }
  galleryCard:
    coverImage: $record.image
    children:
      - { type: text, element: h3, content: $record.name }
  emptyMessage: No products found
```

The shadcn names are the only spelling: `type: gallery` with `layout: carousel` is refused, and the
message names `type: carousel` as the replacement (`-012`). A `gallery`'s `layout` keeps its two
grid arrangements, `grid` and `masonry`.

### Implementation References

- **Schema**: Uses generic `ComponentSchema` with `dataSource`, `galleryCard`, `gridColumns`, `layout` properties
- **Card config**: `card.coverImage`, `card.children`, `card.aspectRatio`, `card.onClick` (`navigate` | `openSheet`, the card-click schema shared with the kanban card), `card.hoverOverlay`

---

## Coverage Summary

| User Story                            | Title        | Spec Count | Status |
| ------------------------------------- | ------------ | ---------- | ------ |
| US-PAGES-DATA-COMPONENTS-DATA-GALLERY | Data Gallery | 40         | ✅     |
| **Total**                             |              | **40**     |        |
