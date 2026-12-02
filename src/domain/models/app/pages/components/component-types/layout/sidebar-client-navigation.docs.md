# Client-side Navigation

> Every page of an app moves to another page of the same app without reloading the document. The current-entry mark follows every move, including one a script of your own makes.

A link to another page of your app swaps the page's content in place, with nothing to configure. Tables and boards you have seen show their rows at once when you come back.

```html
<a href="/pipeline">Pipeline</a>
<a
  href="/export.csv"
  data-no-spa
  >Download</a
>
<!-- data-no-spa loads the page in full -->
```

The title, back and forward follow the destination, and the sidebar marks the right entry. A site built with `sovrium build` navigates the same way on any static host.

:::details When a link loads the whole page instead

- A click with a modifier key, a middle click, `target="_blank"`, `download`, or `data-no-spa`.
- A link to another site, to `/_admin`, `/api/`, `/assets/`, or to a fragment of the current page.
- A destination that declares `scripts`, sets `presence: true` or uses a record-bound `layout.sidebar`, or answers with an error or a redirect.
- After someone signs in or out (in any tab), after the server ends the session or changes the reader's access, or after any write from the page: every kept page is dropped.

:::

:::details What is kept, and the cookie it relies on

- Up to 20 pages, in the tab's memory only, never in browser storage. A page the server marks never to store (an invitation, a password-unlocked page) is never kept.
- A kept page shows at once, then is read again in the background. It is replaced where you are only if you have not started using it; otherwise the fresh page shows on your next visit.
- A form comes back as the server drew it, never with what was typed.
- An app with sign-in sets `sovrium-session-mark` (`__Host-sovrium-session-mark` over HTTPS) beside the session cookie. It holds a one-way digest of the session, names nobody, is no credential, and is strictly necessary: it needs no consent.
- It is `SameSite=Strict`, or `SameSite=None` when `SOVRIUM_CORS_ORIGINS` makes the session cookie cross-site.
- Hovering or focusing a link fetches its page ahead, kept 30 seconds. Pages fetched ahead count no visit until you actually go there. Nothing is fetched ahead in data-saver mode or on a very slow connection.
- A page slower than a tenth of a second shows a thin progress bar. A slow section arrives in its place after the rest of the page.
- The sidebar is drawn again with each page, so its own scroll returns to the top.

:::

## Keeping the current entry marked

The sidebar moves its current-entry mark on its own, with nothing to set.

```yaml
pages:
  - name: deals
    path: /deals
    components:
      - type: sidebar # no key: every link moves in place and the mark follows
        groups:
          - label: Sales
            items:
              - { label: Deals, href: /deals }
              - { label: Pipeline, href: /pipeline, activeMatch: prefix }
```

Back and forward need nothing. After your own `pushState`, dispatch `sovrium:navigated`, address first:

```ts
history.pushState({}, '', '/products/widgets')
document.dispatchEvent(
  new CustomEvent('sovrium:navigated', { detail: { path: '/products/widgets' } })
)
```

Dispatch it after the address changes: the sidebar reads `window.location`, not `detail.path`. Sovrium dispatches the same event after each of its own swaps, so your listeners see every navigation.

:::details How the mark moves

- A `prefix` entry keeps its mark across a drill-in.
- A section you collapsed is never re-opened by a move.
- Only the current look changes: your own `link` classes stay on both entries.

:::
