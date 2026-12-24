# Collapsible

> The `collapsible` component: one region hidden behind a single trigger, shown or hidden in place, with no siblings to close.

Use when the person asks: "hide the advanced settings behind a Show more", "fold the release notes away", "open the section by default".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: settings
    path: /settings
    components:
      - type: collapsible
        triggerLabel: Show advanced settings # required: the only thing on the trigger
        children:
          - {
              type: text,
              element: p,
              content: 'Webhook retries, request timeout and the signing secret.',
            }
      - type: collapsible
        triggerLabel: Release notes
        hydrate: true # a button with aria-expanded, driven by a small script
        defaultOpen: true
        children:
          - { type: text, element: p, content: Charts gain radar and radial layouts. }
```

<!-- sovrium:options type:collapsible -->

## Constraints

- A `collapsible` hides one region behind a trigger. Two collapsibles open and close independently. Reference: shadcn/ui Collapsible.
- Without `hydrate`, it is the browser's own disclosure, which works with no script.
- `defaultOpen: true` opens it on load, in either form.

## Prove it live

`/settings` shows "Show advanced settings" closed and the release notes open; clicking a trigger toggles its region.
