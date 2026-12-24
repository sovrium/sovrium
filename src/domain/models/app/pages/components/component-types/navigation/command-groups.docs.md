# Command Box Quick Actions

> The `command` component with `groups`: a keyboard-first box of your own quick actions and links, narrowed as the reader types.

Use when the person asks: "add a quick-actions box with Documentation and Support", "let people ask a question from the command box", "add keyboard shortcuts to the command list", "hide the admin actions from members".

## Operation

No operation ships for this yet: edit the config below.

## Config

One input, results from the sources the page declares. Reference: shadcn/ui Command.

```yaml
pages:
  - name: home
    path: /
    components:
      - type: command
        groups:
          - label: Help
            items:
              - { label: Documentation, href: /docs, icon: book-open, shortcut: ['G', 'D'] }
              - label: Ask "$query" about this app # $query is what the reader typed
                href: /?q=$query
                emptyLabel: Ask a question
```

<!-- sovrium:options type:command depth=3 -->

## Constraints

- `groups` replaces the built-in actions. Typing narrows items by their label, `description` or group name.
- An item runs its `href` or an `action` (`toast` or `navigate`).
- Groups and items take `visibility`; one whose conditions fail is left out of the page.
- It lists only the pages the reader may open, and finds records in the tables she may read. A page in your own `props.pages` that the reader may not open is dropped for her.
- **Create new record in** is offered only for tables she may create in.
- In search mode (`search`), your groups show above the results and the pages your sidebar names are matched too. Pointed at `/api/admin/search`, it searches only the kinds of data the app declares.
- While nothing is typed, a `$query` item shows its `emptyLabel`, or nothing.
- Refused: `type: command-palette`, with a message naming `command`. Rename the `type`.

## Prove it live

Open `/` and type "doc" in the box: only Documentation is left, with its G D shortcut. Type "refunds": the Ask item reads `Ask "refunds" about this app`.
