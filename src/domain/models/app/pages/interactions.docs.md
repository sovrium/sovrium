# Interactions & Auto-Save

> Declarative client-side behaviour: click, hover, scroll and entrance triggers, inline-edit auto-save, and reorderable lists.

Use when the person asks: "make the cards fade in when the page loads", "save changes as I type", "let me drag the steps into order", "the card should grow a little on hover".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: tasks
    fields: [{ id: 1, name: title, type: single-line-text }]
pages:
  - name: tasks
    path: /tasks
    components:
      - type: card
        interactions:
          hover: { scale: 1.02, duration: 200ms } # 0ms applies it instantly
          scroll: { animation: fadeInUp, threshold: 0.3, once: true } # on entering the viewport
          entrance: { animation: fadeIn, delay: 100ms, stagger: 50ms } # once, on load
        children: [{ type: text, content: Quarterly report }]
      - type: table
        dataSource: { table: tasks }
        autoSave: { saveMode: auto } # saves 500 ms after the last keystroke
      - type: reorderable-list
        onReorder: { type: toast, message: Order saved, variant: success, duration: 3000 }
        children: [{ type: text, content: Draft }, { type: text, content: Review }]
```

<!-- sovrium:options InteractionsSchema depth=1 -->

<!-- sovrium:options ClickInteractionSchema -->

<!-- sovrium:options HoverInteractionSchema -->

<!-- sovrium:options ScrollInteractionSchema -->

<!-- sovrium:options EntranceAnimationSchema -->

<!-- sovrium:options AutoSaveConfigSchema -->

## Constraints on triggers

- The four triggers `click`, `hover`, `scroll` and `entrance` are optional and combine. `click` combines behaviours too: `{ animation: pulse, submitForm: settings-form }`.
- The keys have no `on` prefix: `onClick` is not an interaction key and never fires.
- What an action does when it runs: **Actions & Responses**.
- A card or an item follows the same addresses as a button, `openInNewTab` included: a page of the app, a `#section` or `?query` of the page, a web address (opened in a new tab), `mailto:` and `tel:`. Any other address leaves it a plain card or item.
- `entrance` motions: `fade…` enters from transparent, `…Up` rises, `…Down` drops, `…Left` and `…Right` slide in, `zoomIn` grows from 95%. Without a `duration`, it runs for 150 ms.

## Constraints on auto-save

- The status (Saving…, Saved, or an error with a retry) always shows.
- Only the changed cell is sent, rapid edits batch into one request, and leaving the page saves what is pending.
- On a `form` editing one record, only the fields the reader changes are sent, and every change is sent, even back to a field's default.
- Opening the page sends nothing, and a field's default is not written on open. A value still shown as it was read, such as a multi-select's options, is not a change.
- When she goes back to an earlier value while a save is on its way, the value she leaves is the one stored. What she types before the page finishes loading is saved once the form is ready.

## Constraints on reordering

- `reorderable-list` reorders `children` by drag or keyboard, each with a drag handle; `dataSource` can bind them to a table.
- `onReorder` runs when the order settles. Refused: anything but a toast action `{ type: toast, message, variant, duration }`; `duration` is in milliseconds.

## Prove it live

Edit a task title on `/tasks`: "Saving…" then "Saved" shows, and a reload keeps the new title.
