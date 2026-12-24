# Upgrade to 0.48: page head, analytics and language keys removed

> The page head, analytics and language keys Sovrium 0.48 removes: preloading, privacy signals, sessions and the remembered language are now engine behaviour.

Use when the person asks: "meta.preload is refused since 0.48", "respectDoNotTrack is refused", "where did persistSelection go?", "how do I add my own link tag now?".

## Operation

No operation ships for this yet: delete each key where `sovrium validate` points. A head element of your own goes in `meta.customElements`.

```bash
sovrium validate app.yaml   # with 0.48: names each removed key and its replacement
```

## Upgrading from 0.47 to 0.48: page metadata

| Removed                                          | Replace with                                                                                                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages[].meta.preload`                           | Nothing: the engine preloads the font file the page draws with and fetches its first image first. Delete the key; a head element of your own goes in `meta.customElements`.                          |
| `pages[].meta.dnsPrefetch`                       | Nothing: the engine connects early to each outside origin the page loads a script, a stylesheet or fonts from, at most four. Delete the key; a `link` tag of your own goes in `meta.customElements`. |
| `pages[].meta.analytics.providers[].dnsPrefetch` | Nothing: the engine connects early to the origin of the provider's `scripts`, once the visitor's consent allows it. Delete the key.                                                                  |

## Upgrading from 0.47 to 0.48: analytics

| Removed                                 | Replace with                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `analytics.respectDoNotTrack`           | Nothing: a browser sending Do Not Track is never recorded, on every app. Delete the key.           |
| `analytics.respectGlobalPrivacyControl` | Nothing: a browser sending Global Privacy Control is never recorded, on every app. Delete the key. |
| `analytics.sessionTimeout`              | Nothing: one visitor's events within 30 minutes always count as one session. Delete the key.       |

## Upgrading from 0.47 to 0.48: languages

| Removed                      | Replace with                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `languages.persistSelection` | Nothing: a reader's language choice is always remembered, in the browser, in the cookie the server reads and on a signed-in account. A `/{lang}/` address still opens that language. Delete the key. |

## Prove it live

`sovrium validate app.yaml` with 0.48 prints `Valid configuration: <app name>`.
