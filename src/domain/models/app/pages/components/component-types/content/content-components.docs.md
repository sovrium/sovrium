# Content Components

> Text and prose blocks: headings, paragraphs and Markdown with `text`, keycaps with `kbd`, and a table of contents with `toc`.

Use when the person asks: "add a heading and a paragraph", "show the article body written in Markdown", "show the keyboard shortcut ⌘K", "add a table of contents to the guide".

## Operation

No operation ships for this yet: edit the config below.

## Config

Headings, paragraphs and quotations are all `text` with a different `element`. Its `content` resolves `$record.*`, `$vars.*` and `$t:key`.

```yaml
pages:
  - name: getting-started
    path: /getting-started
    components:
      - { type: toc, props: { sticky: true }, classes: { parts: { linkActive: text-primary } } }
      - { type: text, element: h1, content: Getting Started }
      - type: text
        content: '**Welcome** to Riverside Studio. Press the keys below to search.'
        props: { format: markdown } # sanitised HTML
      - { type: kbd, keys: ['⌘', 'K'] }
      - { type: kbd, keys: ['g', 'i'], separator: 'then' }
```

<!-- sovrium:options type:text -->

<!-- sovrium:options type:kbd -->

## Constraints on `text`

- Reference: shadcn/ui Typography.
- `props.format: markdown` renders `content` as sanitised HTML, so record-supplied Markdown (`content: '$record.body'`) cannot run a script.
- For a whole page from a Markdown file, use the page-level `markdown` property instead.
- `element: code` is plain inline code, with no highlighting; use the `code` type for a block. `element: kbd` is one key inside a sentence; use the `kbd` type for a shortcut.
- A reference that resolves to nothing (an empty `$record` field, `$app.version` with no version declared) draws no element. Give it an `id`, a `role` or `aria-live` to keep it for a script to fill.
- `content: ""` draws the element, empty.

## Constraints on `kbd` and `toc`

- `kbd` draws one keycap per key. Reference: shadcn/ui Kbd.
- `separator` is text between the caps, never a cap, such as `'+'` or `'then'`; without it the caps sit side by side.
- Write a shortcut as `kbd`, not `code`: a code block offers to copy `⌘`.
- `toc` builds a table of contents from the page's headings. Reference: no shadcn counterpart.
- The `toc` link to the section being read is marked; style it with the `linkActive` part. `props.sticky: true` keeps it in view while the reader scrolls.

## Prove it live

Open `/getting-started`: the heading, the bold "Welcome", two keycap groups and a table of contents listing "Getting Started" all show.
