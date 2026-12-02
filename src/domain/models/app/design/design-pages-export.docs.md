# Exporting Pages to Design Tools

> Hand a designer your pages, drawn as the app draws them, for Claude Design, Figma or Penpot: the flags, the files, and what each tool receives.

`--pages` adds your pages to the design-system bundle, drawn as the app draws them. A designer reworks them in Claude Design, Figma or Penpot, and **Importing Designed Pages** brings the edits back.

```bash
sovrium design-system app.yaml --format bundle --pages --output design-system
sovrium design-system app.yaml --format bundle --pages --seed seed --as ada@example.com --output design-system
```

An admin downloads the same with `GET /api/admin/design-system.zip?pages=true`. Without `--pages`, the bundle is unchanged, file for file.

## What it writes

| File                                     | What it holds                                                                                                                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages/<name>.page.html`                 | The page as Sovrium draws it, opening offline with `pages/pages.css`. Every node carries `data-sovrium-id`: the page name and its position (`dashboard:/components/1/children/0`). |
| `pages/<name>.tree.json`                 | What a designer may change: each node's type, key, variant, size, layout at each breakpoint with its token, and literal text.                                                      |
| `pages/node-map.json`                    | What a design tool never holds: bindings, data sources, visibility rules, translation keys, interactions, the page path and meta, and a hash per node.                             |
| `pages/page-sidecars.json`               | For a TypeScript config only: where each page's `<name>.page.json` sidecar goes.                                                                                                   |
| `adapters/figma/pages/<name>.figma.json` | A page document for the Sovrium Figma plugin.                                                                                                                                      |
| `adapters/penpot/<app>.penpot`           | Every page in one Penpot file, imported with no plugin.                                                                                                                            |
| `adapters/claude-design/canvas/`         | Your pages as a Claude Design canvas.                                                                                                                                              |

A page with one heading writes this `home.tree.json`:

```json
{
  "format": "sovrium.design-system.page-tree",
  "version": 1,
  "page": "home",
  "nodes": [
    {
      "id": "home:/components/0",
      "type": "text",
      "content": "Hello",
      "children": []
    }
  ]
}
```

`data-sovrium-id` appears only in an export, never on a served page.

## How a page is drawn

By default each page is drawn as a sample admin meets it, at one fixed instant, from a dataset built from your field definitions. Two exports of one config are identical.

| What the page holds                                                                 | How it is drawn                                  |
| ----------------------------------------------------------------------------------- | ------------------------------------------------ |
| A node a visibility rule hides from some readers, a closed tab panel, a dialog body | drawn, hidden where the page hides it            |
| An `access` rule naming only custom roles                                           | as the first role it names                       |
| A route parameter (`/records/:table`)                                               | the first table for a table segment, else `1`    |
| A data component the dataset cannot fill                                            | its empty state                                  |
| Translated or bound text                                                            | drawn; only its key or expression is kept        |
| An image in your public directory                                                   | copied in; an `https://` image keeps its address |

:::details Pages skipped or named in the output

- A page that redirects a signed-in admin (the `auth.landingPath` page, say) is skipped and named with where it sends.
- An image `src` naming no file is named by page and node.
- A page that answers the drawing account no page, such as one bound to the reader's own row, is skipped and named. The note says to draw it with `--as <email> --page <name>`.
- A page named with `--page` still stops the export. When no page is left to draw, nothing is written.

:::

## Drawing real screens

Six flags draw the pages as people see them. None changes the default output.

| Flag                           | What it does                                                                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--seed <dir>`                 | Draws from your seed files, as the first seeded account of each page's role. A record page is drawn per seeded record, at its routed address, a table from its first 300 rows. Secrets read `••••••••`. |
| `--records <n>`                | How many seeded records get a board each.                                                                                                                                                               |
| `--now <instant>`              | Fixes the clock relative dates are drawn against.                                                                                                                                                       |
| `--as <email>`                 | With `--seed`, draws every page as that seeded account: its name, its role's pages and branches, and its row and field rules.                                                                           |
| `--state <page>:<key>=<value>` | Adds a board per state, such as a query value.                                                                                                                                                          |
| `--prototype`                  | Makes Claude Design boards clickable. `--prototype=app` adds one Prototype board whose changes carry across pages.                                                                                      |

:::details What `--as` and `--prototype` change

- Under `--as`, a page closed to that account is skipped and named, and each board holds only the rows and fields it may read. A note per page says how many records it left out.
- `--state <page>:role=<role>` is refused with `--as`, since it would draw another account.
- The Prototype board plays as the role its `role` Tweak names, in the language its `language` Tweak names. Links, tabs, menus, selects and forms play. Signing in opens that role's landing page. A button starting an automation shows its pending and success states without running anything.
- A page routed by a slug field, or drawn from a content folder, is skipped and named when it has nothing to draw at.
- A record page's address takes the field its route parameter names, when the table declares it, else the record's id. A record with no value there is left out and counted in the note.

:::

## Figma and Penpot

| Tool   | What it receives                                                                                                                                                                                                                                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Figma  | One board per page at 375px, plus one per breakpoint your layout uses. Containers are auto-layout frames with spacing bound to the bundle's Figma variables (`spacing/4`). Kit components are instances; templates and data-bound nodes are locked. Bound text reads as its value's name in brackets. |
| Penpot | One Penpot page per page, each a 375px board of flex frames. Penpot has no breakpoints, so only the base layout is drawn and a breakpoint layout survives the round trip unchanged. Tokens come from `tokens-studio/tokens.json`.                                                                     |

:::details When a `.penpot` file is refused on import

A file in Penpot's older binary format is refused. Open it in Penpot 2 and export it again.

:::

## Claude Design

```text
adapters/claude-design/canvas/
├── canvas.json          # one canvas page per section: public, sign-in, signed-in, role pages
├── home/Home.dc.html    # one board per page, nodes marked with data-kit and data-sovrium-id
├── sovrium-export.json  # what each board drew, so a re-import tells a deletion from a config change
├── pages.css            # the stylesheet the boards are painted with
└── ds/<app>/            # your design system: tokens.json, fonts/, components/bundle.js
```

Buttons and badges on a board mount your design system's own components. Publish the Claude Design project first, then open the canvas and let it install that published project in place of the record the export wrote.

A board loads nothing but the `https` images your config names. Links point at `#`, and bound text shows a placeholder such as `[name]`. Each component's rules travel as attributes; see **Importing Designed Pages**.

:::details When a board is cut short

A page drawn taller than 8000px, the canvas's board limit, stops at the limit with a note on the canvas. The output names it with its height.

:::

## Related reading

- **Importing Designed Pages**: bring the reworked pages back into your config.
- **The Portable Bundle**: the rest of the bundle and each tool's token folder.
