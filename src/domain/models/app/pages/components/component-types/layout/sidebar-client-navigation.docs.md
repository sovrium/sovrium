# Client-side Navigation

> Every page of an app moves to another page of the same app without reloading the document. The current-entry mark follows every move, including one a script of your own makes.

Use when the person asks: "pages should open instantly without a flash", "the menu should highlight the page I moved to", "this download link reloads the whole page", "my own script changes the address and the menu does not follow".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: deals
    path: /deals
    components:
      - type: sidebar # nothing to set: every in-app link moves in place and the mark follows
        groups:
          - label: Sales
            items:
              - { label: Deals, href: /deals }
              - { label: Pipeline, href: /pipeline, activeMatch: prefix }
```

## Constraints on what moves in place

- A link to another page of your app swaps the content in place; the title, back and forward follow the destination. A site built with `sovrium build` navigates the same way on any static host.
- A link loads the whole page instead on: a modifier key, a middle click, `target="_blank"`, `download`, or `data-no-spa` (`<a href="/export.csv" data-no-spa>`).
- Also in full: a link to another site, to `/_admin`, `/api/`, `/assets/`, or to a fragment of the current page; a destination that declares `scripts`, sets `presence: true` or uses a record-bound `layout.sidebar`, or answers with an error or a redirect.
- Every kept page is dropped after someone signs in or out (in any tab), after the server ends the session or changes the reader's access, or after any write from the page.

## Constraints on what is kept

- Up to 20 pages, in the tab's memory only, never in browser storage. A page the server marks never to store (an invitation, a password-unlocked page) is never kept.
- A kept page shows at once, then is read again in the background. It is replaced where you are only if you have not started using it; otherwise the fresh page shows on your next visit. A form comes back as the server drew it, never with what was typed.
- Hovering or focusing a link fetches its page ahead, kept 30 seconds, counting no visit until you go there. Nothing is fetched ahead in data-saver mode or on a very slow connection.
- A page slower than a tenth of a second shows a thin progress bar. A slow section arrives in its place after the rest. The sidebar is drawn again with each page, so its own scroll returns to the top.
- An app with sign-in sets `sovrium-session-mark` (`__Host-sovrium-session-mark` over HTTPS) beside the session cookie: a one-way digest of the session that names nobody, is no credential and is strictly necessary, so it needs no consent. It is `SameSite=Strict`, or `SameSite=None` when `SOVRIUM_CORS_ORIGINS` makes the session cookie cross-site.

## Constraints on the mark

- Back and forward need nothing. After your own `history.pushState`, dispatch `sovrium:navigated` on `document`: `new CustomEvent('sovrium:navigated', { detail: { path: '/products/widgets' } })`.
- Dispatch it after the address changes: the sidebar reads `window.location`, not `detail.path`. Sovrium dispatches the same event after each of its own swaps, so your listeners see every navigation.
- A `prefix` entry keeps its mark across a drill-in. A section you collapsed is never re-opened by a move. Only the current look changes: your own `link` classes stay on both entries.

## Prove it live

From `/deals`, click Pipeline: the address changes without a full reload (the network panel shows no document request) and Pipeline carries `aria-current="page"`.
