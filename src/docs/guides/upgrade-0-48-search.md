# Upgrade to 0.48: search and navigation keys removed

> The search timing, search engine and sidebar navigation keys Sovrium 0.48 removes: every search waits the same, and every page moves to the next without reloading.

Use when the person asks: "debounceMs is refused since 0.48", "searchEngine is refused on my data source", "clientSideNavigation is refused on my sidebar".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: search

| Removed                     | Replace with                                                                                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dataSource.searchEngine`   | Nothing: the engine chooses where a search list searches. When every row fits one records page of 100 the browser searches them; past that each query goes to the database, by word over a `fullTextSearch` field and by substring otherwise. Delete the key. |
| `dataSource.debounceMs`     | Nothing: a search list applies a typed query 250 ms after the last keystroke, at once on Enter or a paste. Delete the key.                                                                                                                                    |
| `search-input` `debounceMs` | Nothing: a search box publishes a typed query 250 ms after the last keystroke, at once on Enter or a paste. Delete the key; `minQueryLength` stays.                                                                                                           |

## Upgrading from 0.47 to 0.48: navigation

| Removed                             | Replace with                                                                                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `clientSideNavigation` on `sidebar` | Nothing: every page of the app moves to the next without reloading the document. Delete the line. To have one link load its page in full, give it `data-no-spa` in its `props`.    |
| `trackNavigation` on `sidebar`      | Nothing: the current entry stays marked on every move inside the app. Delete the line. A script of your own that changes the address dispatches `sovrium:navigated` on `document`. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`, and a sidebar link opens its page without a full reload.
