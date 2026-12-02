# Link Actions

> Minting, re-pointing and retiring a tracked short link from inside a workflow: the address a later step receives, and the three refusals that fail the step.

`link` steps mint, re-point and retire a tracked short link at run time, for a campaign or a product that did not exist when the config was written.

```yaml
- name: mint
  type: link
  operator: create
  props:
    slug: 'product-{{trigger.record.handle}}'
    destination: 'https://example.com/products/{{trigger.record.handle}}'
    title: '{{trigger.record.name}}: launch'
    utm: { source: newsletter, medium: email, campaign: launch }

- name: announce
  type: email
  operator: send
  props:
    to: '{{trigger.record.owner_email}}'
    subject: 'Your link is live'
    body: '{{steps.mint.result.shortUrl}}'
```

| Operator | Props                                                              | Does                                                                  |
| -------- | ------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `create` | `slug`, `destination`, `title?`, `tags?`, `notes?`, `utm?`         | Mints a link and returns its address                                  |
| `update` | `slug`, plus any of `destination`, `title`, `tags`, `notes`, `utm` | Re-points or re-labels an existing link; omitted props are left alone |
| `delete` | `slug`                                                             | Retires a link, softly: the click history survives                    |

<!-- sovrium:options LinkActionSchema -->

`create` and `update` return:

| Field         | Value                                 |
| ------------- | ------------------------------------- |
| `slug`        | The resolved slug, after templates    |
| `destination` | Where the link now points             |
| `shortUrl`    | The absolute address                  |
| `qrUrl`       | The absolute QR code for that address |

Both addresses are absolute, ready for an email, an SMS or a PDF. Set `BASE_URL` in production: it is the address a customer's link carries.

:::details When a link step is refused

| Refusal                   | Meaning                                                                |
| ------------------------- | ---------------------------------------------------------------------- |
| `LINK_RESERVED_SLUG`      | The slug is `overview` or `series`, which the console's own API claims |
| `LINK_IS_CONFIG_DECLARED` | The slug is declared in the `links` block; edit the config file        |
| `LINK_SLUG_TAKEN`         | A live link already holds it; pick another slug                        |

- Templates resolve first, then the result is checked: a slug that is not slug-shaped, or a destination that is not a path or an `http(s)` URL (`javascript:`, `data:`), fails the step.
- `update` and `delete` touch only links created at run time, never ones the `links` block declares.
- Minting a taken slug keeps the first link. Use `update` to re-point, and `continueOnError: true` where a refused mint should not stop the run.

:::

## Retiring a link

`delete` is soft: the link answers `404` and its click history stays. Deleting twice succeeds, and a retired slug can be minted again. There is no rename: mint a new link.
