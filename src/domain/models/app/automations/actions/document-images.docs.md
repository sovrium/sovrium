# Generated Images

> Render an SVG or HTML template filled with your data into a PNG, JPEG or WebP picture, such as a social card for each article.

Use when the person asks: "make a share image for each blog post", "generate a badge picture for every member", "create a certificate image when the course is done".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: articles
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: card, type: single-attachment },
      ]
automations:
  - name: article-card
    trigger: { type: record, table: articles, events: [create] }
    actions:
      - name: socialCard
        type: document
        operator: generateImage
        props:
          template: { inline: '<h1>{{title}}</h1>' } # or { asset: templates/og-card.html }
          templateType: html
          preset: og # 1200 × 630, edge to edge
          data: { title: '{{trigger.data.title}}' }
          output:
            filename: 'card-{{trigger.data.id}}.png'
            attachTo: { table: articles, record: '{{trigger.data.id}}', field: card }
```

Templates, data and where the file goes follow **Document Actions** and **Generated File Output**.

## Constraints

- An SVG template renders inside Sovrium, in Geist by default; declare a `.ttf` or `.otf` asset for Greek or another font. An SVG fetches nothing. An SVG over 16,384 pixels on a side, or 40 megapixels, is refused.
- An HTML template renders in the browser engine at a `width` viewport (1200 by default). `format` is `png`, `jpeg` or `webp`; `quality`, `height` and `locale` are optional.
- `preset: og` refuses `width`, `height`, `format: webp` and SVG.
- A zero or negative size, or a value outside its list, fails the step naming it.

## Constraints on what an HTML render can reach

These hold for `generatePdf` too.

- Scripts are off. Images, fonts and stylesheets load from `assets` or `data:` URLs only; any other URL is removed unless `allowRemoteAssets: true`, which fetches through the outbound guard.
- With no renderer configured, the step fails with `renderer_unavailable`, naming the `RENDERER_*` variable.
- A limit or a timeout fails with `render_limit_exceeded` or `render_timeout`; nothing is written.

## Prove it live

Create an article: the run history shows `socialCard` with `width: 1200` and `height: 630`, and the record's `card` field holds the PNG.
