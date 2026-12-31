# Action Type: Document Generate Image — Social Card Preset

> **Feature Area**: Automations - Document Actions
> **Schema**: `src/domain/models/app/automations/actions/document/generate-image.ts` (`preset`)
> **Decisions**: DEC-360 rule 1 (the preset, rendered by the browser engine), DEC-331 (`RENDERER_*`); engines in ADR-040 D4
> **Family**: [document.md](../document.md) — `US-AUTOMATIONS-ACTIONS-DOCUMENT-GENERATE-IMAGE`, the operator this preset configures

## US-AUTOMATIONS-ACTIONS-DOCUMENT-SOCIAL-CARD: Social card preset

**As a** developer,
**I want to** set `preset: og` on a document generateImage action to render an HTML template into a social card,
**so that** every article, event or product record gets the 1200 × 630 preview image that link previews on social networks and messaging apps show, without sizing it by hand.

### Overview

`preset: og` is a shorthand on `document/generateImage`: the HTML template is rendered by the **browser engine** (`RENDERER_*`) at exactly **1200 × 630 pixels**, the size Open Graph and the large Twitter/X card expect, into a **PNG** by default or a **JPEG** with `format: jpeg`. A social card is never AVIF, since several networks do not read it.

The preset fixes everything the size depends on, so `width`, `height`, `format: webp` and an SVG template are refused with it by `validate`: `preset 'og' renders an HTML template at a fixed 1200 × 630 as PNG or JPEG; remove width, height, format webp and templateType svg`.

**It is an HTML render like any other**: the same sandbox (scripts off, sub-resources from `assets` and `data:` only unless `allowRemoteAssets`), the same escaping of `data`, the same limits. There is no browserless road: with no browser engine, the step fails with `renderer_unavailable`, naming `RENDERER_PROVIDER`, and writes nothing. (An SVG card needs no engine — render it with `document/generateImage` and its own `width` and `height`.)

### Configuration

```yaml
automations:
  - name: article-card
    trigger:
      type: record
      table: articles
      events: [create, update]
    actions:
      - name: renderCard
        type: document
        operator: generateImage
        props:
          preset: og
          template: { asset: templates/og-card.html }
          data:
            article: '{{trigger.data}}'
          output:
            filename: 'og-{{trigger.data.slug}}.png'
            attachTo: { table: articles, record: '{{trigger.data.id}}', field: og_image }
```

### Acceptance Criteria

| Spec ID                                               | Criterion                                                                                                               | Status |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-001        | The og preset renders an HTML template filled from data into a 1200 by 630 PNG through the browser engine               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-002        | The og preset with format jpeg stores a JPEG of the same size                                                           | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-003        | The card shows the data it was given: two different titles give two different images, and the same title the same image | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-004        | A value from data that contains markup is drawn as text and never becomes an element of the card                        | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-005        | A remote image the card template names is never requested                                                               | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-006        | With no browser engine the og preset fails the step with renderer_unavailable, and no file is written                   | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-007        | A width, a height, the webp format or an SVG template with the og preset is refused by validate                         | ✅     |
| APP-AUTOMATION-ACTION-DOCUMENT-SOCIAL-CARD-REGRESSION | A developer renders the social cards of two articles as PNG and JPEG, and data cannot add an element to them            | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/document/generate-image.ts` (`preset` and its filter)
- **Engine**: the `DocumentRenderer` port's screenshot road, at a 1200 × 630 viewport (ADR-040 D2, D4)
