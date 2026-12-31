# Product photos gallery

> Give each product a photo and show the products as a grid of picture cards.

Use when the person asks: "add a photo to each product and show them as a gallery", "a catalogue with pictures", "show my items as cards".

## What it means

The photo is a `single-attachment` field in a public bucket, so visitors can load it. A `gallery` component draws one card per product, with the photo as its cover.

## Config

```yaml
buckets:
  - name: product-photos
    public: true # images readable by anyone
    allowedMimeTypes: [image/*]
tables:
  - name: products
    fields:
      - { id: 1, name: name, type: single-line-text, required: true }
      - { id: 2, name: price, type: currency, currency: EUR }
      - { id: 3, name: photo, type: single-attachment, bucket: product-photos }
    permissions: { read: all, create: [admin], update: [admin], delete: [admin] }
pages:
  - name: shop
    path: /shop
    components:
      - type: gallery
        dataSource: { table: products }
        gridColumns: { mobile: 1, md: 2, lg: 3 }
        galleryCard:
          coverImage: '$record.photo'
          aspectRatio: '4:3'
          children:
            - { type: text, element: h3, content: '$record.name' }
```

## Engine features

- **Buckets Overview**: a `public` bucket.
- **Attachment Fields**: `single-attachment`.
- **Galleries**: `galleryCard`, `coverImage`, `gridColumns`.
- **Image Resize & Fit**: a smaller copy of a photo by its address.

## Prove it live

`sovrium validate` passes. `/shop` shows one card per product, with its photo, to a visitor who is not signed in.

## When they say it's wrong

- "Open a product page on click": `onClick: { type: navigate, path: '/shop/$record.id' }` under `galleryCard`, and a page at that path.
- "Hide the price from visitors": leave `price` out of the card, or give it a field rule.
