# Scripts

> A page's `scripts` block (external dependencies, inline snippets, client-side feature flags and config data), plus the sandboxed `customHTML` component.

Use when the person asks: "add the Plausible script to the dashboard", "embed this chat widget", "paste this HTML block on the page", "turn on the beta panel for this page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: dashboard
    path: /dashboard
    scripts:
      externalScripts:
        - { src: 'https://plausible.io/js/script.js', defer: true, position: head }
        - { src: 'https://cdn.example.com/widget.js', async: true, position: body-end }
      inlineScripts:
        - { code: 'await window.widget.ready()', async: true } # async allows top-level await
      features:
        betaPanel: true
        liveChat: { enabled: true, config: { provider: intercom, appId: abc123 } } # free-form config
    components:
      - { type: customHTML, content: '<div style="color: var(--color-primary)">Custom block</div>' }
```

<!-- sovrium:options ScriptsSchema depth=1 -->

<!-- sovrium:options ExternalScriptSchema -->

<!-- sovrium:options InlineScriptSchema -->

<!-- sovrium:options FeatureConfigSchema -->

## Constraints

- Most behaviour needs no script: try **Interactions & Auto-Save** first.
- `scripts` is a page property. There is no app-wide block: a script every page needs is declared on every page.
- The inline key is `inlineScripts`, not `inline`.
- `external` is an alias of `externalScripts`. A `src` declared under both renders one tag, with the attributes of its `externalScripts` entry.
- A feature is a boolean, or an object whose free-form `config` carries what a widget needs.

## Constraints on `customHTML`

- `customHTML` embeds raw HTML in a sandbox: it reads the design's CSS custom properties but cannot reach the page's JavaScript.
- The type is `customHTML`, exactly; `custom-html` does not render.
- `htmlSrc` names a file in the app, written from the folder that holds the config, and wins over `content`. An absolute path or a `..` segment is refused.
- An `htmlSrc` that cannot be read, or whose links lead outside the app, shows a one-line notice in its place; the rest of the page renders. One below a name starting with a dot, or in the data directory, shows it too.
- Scripts and inline event handlers are removed.
- A table keeps its `caption` and its cells' `scope`, `colspan`, `rowspan`, `headers` and `abbr`, so a screen reader announces it by its caption and reads each cell with its headers.

## Prove it live

View the source of `/dashboard`: the Plausible tag is in the head, and the custom block shows in the primary colour.
