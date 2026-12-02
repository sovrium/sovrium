# Scripts

> A page's `scripts` block (external dependencies, inline snippets, client-side feature flags and config data), plus the sandboxed `customHTML` component.

Most interactivity needs no JavaScript from you (see **Interactions & Auto-Save**). When you need your own, declare it in the page's `scripts` block.

```yaml
pages:
  - name: Dashboard
    path: /dashboard
    scripts:
      externalScripts:
        - { src: 'https://plausible.io/js/script.js', defer: true, position: head }
        - { src: 'https://cdn.example.com/widget.js', async: true, position: body-end }
      inlineScripts:
        - { code: 'await window.widget.ready()', async: true } # async allows top-level await
      features: { betaPanel: true }
    components:
      - { type: text, element: h1, content: 'Dashboard' }
```

`scripts` is a page property. There is no app-wide block: a script every page needs is declared on every page.

:::details When a script does not load

- The inline key is `inlineScripts`, not `inline`.
- `external` is an alias of `externalScripts`. A `src` declared under both renders one tag, with the attributes of its `externalScripts` entry.

:::

## Feature flags

`features` exposes named toggles to the client. A feature is a boolean, or an object whose free-form `config` carries what a widget needs.

```yaml
pages:
  - name: Dashboard
    path: /dashboard
    scripts:
      features:
        darkMode: true
        liveChat: { enabled: true, config: { provider: intercom, appId: abc123 } }
```

## `customHTML`

`customHTML` embeds raw HTML in a sandbox: it reads the design's CSS custom properties but cannot reach the page's JavaScript. `htmlSrc` names a file from the project root and wins over `content`.

```yaml
pages:
  - name: Embed
    path: /embed
    components:
      - type: customHTML
        content: '<div style="color: var(--color-primary)">Custom block</div>'
```

:::details When `customHTML` renders nothing or an error

- The type is `customHTML`, exactly. `custom-html` does not render.
- An `htmlSrc` that cannot be read shows an error in its place; the rest of the page renders.

:::

## Configuration

<!-- sovrium:options ScriptsSchema depth=1 -->

<!-- sovrium:options ExternalScriptSchema -->

<!-- sovrium:options InlineScriptSchema -->

<!-- sovrium:options FeatureConfigSchema -->
