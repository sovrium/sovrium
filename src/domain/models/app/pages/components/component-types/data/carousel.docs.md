# Carousels

> The `carousel` component: a gallery's record cards on one track, walked with the arrow buttons or the keyboard.

Use when the person asks: "a slider of our products", "show the testimonials one after the other", "a carousel of the latest projects".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: products
    fields:
      - { id: 1, name: name, type: single-line-text }
      - { id: 2, name: photo, type: single-attachment }
pages:
  - name: home
    path: /
    components:
      - type: carousel
        dataSource: { table: products, limit: 8 }
        emptyMessage: No product yet
        galleryCard:
          coverImage: '$record.photo'
          children:
            - { type: text, element: h3, content: '$record.name' }
```

<!-- sovrium:options type:carousel depth=3 -->

## Constraints

- It takes the gallery's `dataSource`, `galleryCard` and `emptyMessage`; the card follows the rules of **Galleries**.
- Refused: `layout`, `gridColumns` or `featured` on a `carousel`. Use a `gallery` for a grid.
- Refused: `layout: carousel` on a `gallery`. Write `type: carousel`.
- Refused by `sovrium validate`: a data component in a carousel's card, written there or brought in by a template. Link to a page that shows it.
- Reference: shadcn/ui Carousel.

## Prove it live

Open `/`: one product card at a time, and the arrow buttons or the arrow keys walk to the next.
