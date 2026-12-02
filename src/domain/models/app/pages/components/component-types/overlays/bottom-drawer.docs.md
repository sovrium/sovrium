# Drawer

> The `drawer` component is a drawer: a panel that rises from the bottom edge and is dragged down to dismiss.

A `drawer` rises from the bottom of the screen, where a phone user's thumb already is: filters, a short form. Open it as a `dialog`, from a trigger pointing at its `props.id`. Reference: shadcn/ui Drawer.

```yaml
components:
  - type: button
    props:
      label: Filters
      interactions:
        click:
          modal: filters-drawer
  - type: drawer
    props:
      id: filters-drawer
    title: Filter listings # names it to assistive technology
    description: Narrow the listings by district and price.
    snapPoints: [0.4, 1] # opens at 40% of the screen, a drag takes it to full
    children:
      - type: text
        element: p
        content: District and price filters go here.
```

`side: top` brings it down from the top. `handle` draws a grip. `modal: false` keeps the page behind usable. `swipeToDismiss: false` keeps it open after a drag; Escape and the overlay still close it.

:::details When a drawer is refused

- `snapPoints` must be ascending fractions between 0 and 1.
- The keys of the side panel (`drawerSide`, `drawerSize`, `dataSource`, `recordFields`…) are refused with a message naming `sheet`. Rename the `type` to `sheet` and keep every key.

:::

<!-- sovrium:options type:drawer -->
