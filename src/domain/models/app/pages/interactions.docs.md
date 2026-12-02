# Interactions & Auto-Save

> Declarative client-side behaviour: click, hover, scroll and entrance triggers, inline-edit auto-save, and reorderable lists.

`interactions` attaches behaviour to a component: on click, hover, scroll or page load. What an action does when it runs is in **Actions & Responses**.

```yaml
pages:
  - name: Settings
    path: /settings
    components:
      - type: button
        content: Save
        interactions:
          click: { animation: pulse, submitForm: settings-form } # behaviours combine
        action:
          type: crud
          operation: update
          table: settings
          onSuccess: { toast: { variant: success, message: 'Saved' } }
```

## The four triggers

Each trigger is optional, and they combine freely. The keys have no `on` prefix: `interactions.click`, never `onClick`.

```yaml
- type: card
  interactions:
    hover: { scale: 1.02, duration: 200ms } # 0ms applies it instantly
    scroll: { animation: fadeInUp, threshold: 0.3, once: true } # fires on entering the viewport
    entrance: { animation: fadeIn, delay: 100ms, stagger: 50ms } # once, on load
  children:
    - { type: text, content: Quarterly report }
```

`entrance` plays shadcn/ui's motion: `fade…` enters from transparent, `…Up` rises, `…Down` drops, `…Left` and `…Right` slide in, and `zoomIn` grows from 95%. Without a `duration`, it runs for 150 ms.

:::details When an interaction never fires

An `on`-prefixed key (`onClick`) is not an interaction key. Write `click`, `hover`, `scroll` or `entrance`.

:::

<!-- sovrium:options InteractionsSchema depth=1 -->

<!-- sovrium:options ClickInteractionSchema -->

<!-- sovrium:options HoverInteractionSchema -->

<!-- sovrium:options ScrollInteractionSchema -->

<!-- sovrium:options EntranceAnimationSchema -->

## Auto-save

`autoSave` saves inline edits as the reader types, most often on a `table`. With `saveMode: auto`, an edit saves 500 ms after the last keystroke.

```yaml
- type: table
  dataSource: { table: tasks }
  autoSave: { saveMode: auto }
```

The status (Saving…, Saved, or an error with a retry) always shows. Only the changed cell is sent, rapid edits batch into one request, and leaving the page saves what is pending.

<!-- sovrium:options AutoSaveConfigSchema -->

## `reorderable-list`

A list the reader reorders by drag or keyboard. `children` hold the items, each with a drag handle; `dataSource` can bind them to a table. `onReorder` runs when the order settles.

```yaml
- type: reorderable-list
  onReorder: { type: toast, message: Order saved, variant: success, duration: 3000 }
  children:
    - { type: text, content: Draft }
    - { type: text, content: Review }
```

:::details When `onReorder` is refused

`onReorder` must be a toast action (`{ type: toast, message, variant, duration }`). Its `duration` is in milliseconds.

:::

## Related reading

- **Actions & Responses**: what an action does, and what follows.
- **Interactive Components**: buttons, links and what a control does once its action answers.
