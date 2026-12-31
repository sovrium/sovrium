# Upgrade to 0.48: page keys removed

> The page and component keys Sovrium 0.48 removes because they drew nothing or now have one behaviour: transitions, sidebar timers and folds, composer GIF provider, auto-save timing and dialog hydration.

Use when the person asks: "viewTransition is refused since 0.48", "autoSaveDebounceMs is refused", "hydrate is refused on my dialog", "persist is refused on my sidebar".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: pages and sidebars

| Removed                                                                                                               | Replace with                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages[].viewTransition`                                                                                              | Nothing: no page ever drew a transition from it. Delete the key.                                                                              |
| `refreshMode` and `pollIntervalMs` on a `sidebar` source (a group's or an entry's `source`, and its `childrenSource`) | Nothing: the sidebar never re-read its entries on a timer; they are read when the page is drawn and when a disclosure opens. Delete the keys. |
| `sidebar` `persist`                                                                                                   | Nothing: a folding sidebar always remembers its fold in the `sidebar_state` cookie. Delete the key.                                           |

## Upgrading from 0.47 to 0.48: composers, auto-save and dialogs

| Removed                                        | Replace with                                                                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gif.provider` on a `form` drawn as a composer | Nothing: it could only be `giphy` and was never read; how the provider's answer is read follows from the `connection`. Delete the key.                         |
| `autoSave.autoSaveDebounceMs`                  | Nothing: an auto-saved edit is saved 500 ms after the last keystroke, on every component. Delete the key.                                                      |
| `autoSave.showSaveIndicator`                   | Nothing: the save status is always shown while an edit is saved; `saveIndicatorPosition` still says where. Delete the key.                                     |
| `dialog` `hydrate`                             | Nothing: every `dialog` mounts as an island, keeping the focus inside it and giving it back to its trigger. Delete the key; `collapsible` keeps its `hydrate`. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.

## Related reading

**Upgrade to 0.48: grid, board and control keys removed**, **Upgrade to 0.48: live data keys removed**, **Upgrade to 0.48: search and navigation keys removed**.
