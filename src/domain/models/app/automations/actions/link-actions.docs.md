# Link Actions

> Mint, re-point and retire a tracked short link from inside a workflow, for a campaign or a product that did not exist when the config was written.

Use when the person asks: "make a short link for each new product", "send the customer a trackable link", "point the launch link at the new page", "retire the old promo link".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: products
    fields:
      [{ id: 1, name: handle, type: single-line-text }, { id: 2, name: owner_email, type: email }]
automations:
  - name: launch-link
    trigger: { type: record, table: products, events: [create] }
    actions:
      - name: mint
        type: link
        operator: create # or update (re-point), delete (retire)
        props:
          slug: 'product-{{trigger.record.handle}}'
          destination: 'https://riverside.example/products/{{trigger.record.handle}}'
          title: 'Launch'
          utm: { source: newsletter, medium: email, campaign: launch }
      - name: announce
        type: email
        operator: send
        props:
          to: '{{trigger.record.owner_email}}'
          subject: 'Your link is live'
          body: '{{steps.mint.result.shortUrl}}'
```

<!-- sovrium:options LinkActionSchema -->

## Constraints

- `create` takes `slug`, `destination`, and optionally `title`, `tags`, `notes`, `utm`; it mints a link and returns its address.
- `update` takes `slug` plus any of `destination`, `title`, `tags`, `notes`, `utm`; omitted props are left alone.
- `delete` takes `slug`. It is soft: the link answers `404` and its click history stays. Deleting twice succeeds, and a retired slug can be minted again.
- There is no rename: mint a new link.
- `create` and `update` return `slug` (resolved, after templates), `destination`, `shortUrl` (the absolute address) and `qrUrl` (the absolute QR code for that address), ready for an email, an SMS or a PDF.
- Set `BASE_URL` in production: it is the address a customer's link carries.
- Templates resolve first, then the result is checked: a slug that is not slug-shaped, or a destination that is not a path or an `http(s)` URL (`javascript:`, `data:`), fails the step.
- `update` and `delete` touch only links created at run time, never ones the `links` block declares.

## Constraints on refusals

- `LINK_RESERVED_SLUG`: the slug is `overview` or `series`, which the console's own API claims. Pick another slug.
- `LINK_IS_CONFIG_DECLARED`: the slug is declared in the `links` block. Edit the config file instead.
- `LINK_SLUG_TAKEN`: a live link already holds it. Minting a taken slug keeps the first link: use `update` to re-point, and `continueOnError: true` where a refused mint should not stop the run.

## Prove it live

Add a product, then open the run in the run history: the `mint` step's result shows `shortUrl`, and opening that address redirects to the product page.
