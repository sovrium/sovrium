# Command Palette

> The ⌘K overlay Sovrium appends to every page: what it searches and offers, the `palette` property that switches it off, and the `command` component that places your own.

Every page gets a command palette on ⌘K / Ctrl+K, with no configuration. It searches every table you may read and your own pages. Switch it off when your app ships its own overlay on the same keys:

```yaml
name: my-app
palette: { enabled: false } # no palette, and the keystroke stays free
```

<!-- sovrium:options PaletteSchema -->

**Search Overview** has what the default palette returns.

## What it offers

The footer shows its keys (↑ ↓ to move, ↵ to open, Esc to close) in the page language. Rename them under `sovrium.commandPalette.hintNavigate`, `hintOpen` and `hintClose`.

Its pages and « create a record » dialogs follow the reader's access: only pages their session may open, and only text fields their role may read.

:::details Why a page or table is not listed

- A page behind `access` the reader cannot open, or a table or field they may not read.
- A page behind a shared password, before or after the password is typed.
- A page whose address is a pattern, such as `/files/*` or `/stories/:slug`.

:::

## Placing one yourself

A `command` component on a page replaces the appended palette there. Give it a `search` to query your own endpoint:

```yaml
name: my-app
pages:
  - name: Shell
    path: /
    components:
      - type: command
        search:
          endpoint: /api/my-search
          placeholder: Search everything
          kindLabels: { record: Records, form: Forms }
```

Without `search`, it offers the built-in quick actions (go to a page, create a record, toggle dark mode). `search` replaces them.

<!-- sovrium:options CommandPaletteSearchSchema -->

The palette calls your endpoint with `?q=<term>` (or `&q=`), with credentials, and expects grouped results:

```json
{
  "query": "acme",
  "groups": [
    {
      "type": "record",
      "results": [
        {
          "type": "record",
          "entityId": "42",
          "title": "Acme Corp",
          "href": "/customers/42",
          "updatedAt": "2026-09-23T08:00:00.000Z"
        }
      ]
    }
  ]
}
```

Selecting a row opens its `href`. `kindLabels` turns a group's `type` into its heading; an unnamed `type` prints as itself. The console's own kinds (`record`, `submission`, `run`, `user`, `file`, `conversation`, `connection`) are headed in the page language.

:::details When your endpoint is refused or shows nothing

- `endpoint` must be a path on this instance, starting with `/`. `sovrium validate` refuses any other.
- It is not the engine's `/api/command-search`, which answers a different shape. Write your own route.
- Any answer that is not a `200` in this shape shows the no-results state. The palette never shows a fetch error.
- A `record` row whose `href` points into one of your tables (`…/tables/<name>?record=…`) is prefixed with the table's plural label, such as `Client companies · Heartgold Industries`.

:::

## Related reading

- **Search Overview**: the four places a query runs, and which one the default palette reaches.
- **Search Components**: `search-input` and the `list` result display, the other ways to put a search box on a page.
- **Navigation Components**: the other components that move a reader between pages.
