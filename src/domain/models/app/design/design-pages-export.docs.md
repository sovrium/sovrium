# Exporting Pages to Design Tools

> Hand a designer your pages, drawn as the app draws them, for Claude Design, Figma or Penpot: the command, the files, and how each page is drawn.

Use when the person asks: "send our pages to the designer", "open our app's screens in Figma", "let Claude Design rework the dashboard", "export the pages as mockups".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system app.yaml --format bundle --pages --output design-system
sovrium design-system app.yaml --format bundle --pages --page dashboard --output design-system
```

## Constraints

- `--pages` needs `--format bundle`. Without `--pages`, the bundle is unchanged, file for file.
- An admin downloads the same with `GET /api/admin/design-system.zip?pages=true`.
- `pages/<name>.page.html`: the page as Sovrium draws it, opening offline with `pages/pages.css`. Every node carries `data-sovrium-id`: the page name and its position (`dashboard:/components/1/children/0`). `data-sovrium-id` appears only in an export, never on a served page.
- `pages/<name>.tree.json` (`"format": "sovrium.design-system.page-tree"`, `"version": 1`): what a designer may change: each node's type, key, variant, size, layout at each breakpoint with its token, and literal text.
- `pages/node-map.json`: what a design tool never holds: bindings, data sources, visibility rules, translation keys, interactions, the page path and meta, and a hash per node.
- `pages/page-sidecars.json`, for a TypeScript config only: where each page's `<name>.page.json` sidecar goes.
- `adapters/figma/pages/<name>.figma.json`, `adapters/penpot/<app>.penpot` and `adapters/claude-design/canvas/`: what each tool receives, in **Pages in Figma, Penpot and Claude Design**.
- Seeded data, one account's view, states and clickable prototypes: **Drawing Real Screens**. Bringing the edits back: **Importing Designed Pages**. The rest of the bundle: **The Portable Bundle**.

## Constraints on how a page is drawn

- By default each page is drawn as a sample admin meets it, at one fixed instant, from a dataset built from your field definitions. Two exports of one config are identical.
- A node a visibility rule hides from some readers, a closed tab panel, a dialog body: drawn, hidden where the page hides it.
- An `access` rule naming only custom roles: drawn as the first role it names.
- A route parameter (`/records/:table`): the first table for a table segment, else `1`.
- A data component the dataset cannot fill: its empty state. Translated or bound text: drawn; only its key or expression is kept.
- An image in your public directory is copied in; an `https://` image keeps its address. An image `src` naming no file is named by page and node.
- Skipped and named: a page that redirects a signed-in admin (the `auth.landingPath` page, say), with where it sends.
- Skipped and named: a page that answers the drawing account no page, such as one bound to the reader's own row. The note says to draw it with `--as <email> --page <name>`.
- A page named with `--page` that cannot be drawn stops the export. When no page is left to draw, nothing is written.

## Prove it live

The command exits 0, and `design-system/pages/dashboard.page.html` opens in a browser offline, drawn as the app draws it.
