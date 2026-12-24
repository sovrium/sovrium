# Your Own Command Box

> Place a `command` component that replaces the ⌘K palette on a page, with quick actions or results from an endpoint of your own.

Use when the person asks: "the Ctrl+K box should search our own data", "group results as Records and Forms", "a command box on the home page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: shell
    path: /
    components:
      - type: command
        search:
          endpoint: /api/my-search # called with ?q=<term>, with credentials
          placeholder: Search everything
          kindLabels: { record: Records, form: Forms } # a group's type as its heading
```

<!-- sovrium:options CommandPaletteSearchSchema -->

## Constraints

- Without `search`, it offers the built-in quick actions: go to a page, create a record, toggle dark mode. `search` replaces them.
- The endpoint answers `{ "query": "acme", "groups": [{ "type": "record", "results": [{ "type": "record", "entityId": "42", "title": "Acme Corp", "href": "/customers/42", "updatedAt": "2026-09-23T08:00:00.000Z" }] }] }`.
- Selecting a row opens its `href`. An unnamed `type` prints as itself. The console's kinds (`record`, `submission`, `run`, `user`, `file`, `conversation`, `connection`) are headed in the page language.
- Refused by `sovrium validate`: an `endpoint` that is not a path on this instance starting with `/`.
- It is not the engine's `/api/command-search`, which answers another shape: write your own route.
- Any answer that is not a `200` in this shape shows the no-results state; the palette never shows a fetch error.
- A `record` row whose `href` points into one of the app's tables (`…/tables/<name>?record=…`) is prefixed with the table's plural label, such as `Client companies · Heartgold Industries`.

## Prove it live

Press Ctrl+K on `/` and type "acme": the box lists your endpoint's groups under Records and Forms.
