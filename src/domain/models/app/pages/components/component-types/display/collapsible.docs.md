# Collapsible

> The `collapsible` component: one region hidden behind a single trigger, shown or hidden in place, with no siblings to close.

A `collapsible` hides one region behind a trigger: advanced settings, release notes. Two collapsibles open and close independently. Reference: shadcn/ui Collapsible.

```yaml
components:
  - type: collapsible
    triggerLabel: Show advanced settings # required: the only thing on the trigger
    children:
      - type: text
        element: p
        content: Webhook retries, request timeout and the signing secret.
  - type: collapsible
    triggerLabel: Release notes
    hydrate: true # a button with aria-expanded, driven by a small script
    defaultOpen: true
    children:
      - type: text
        element: p
        content: Charts gain radar and radial layouts.
```

Without `hydrate`, it is the browser's own disclosure, which works with no script. `defaultOpen: true` opens it on load, in either form.

<!-- sovrium:options type:collapsible -->
