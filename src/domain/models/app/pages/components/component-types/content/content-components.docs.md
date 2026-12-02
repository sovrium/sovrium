# Content Components

> Text and prose blocks: text and markdown, highlighted code with frames and composed content, keycaps, an auto-generated table of contents, and the search box.

These components draw text: paragraphs and headings, code, keycaps, a table of contents and a search box. Their `content` resolves `$record.*`, `$vars.*` and `$t:key`.

```yaml
components:
  - type: text
    element: h1
    content: Getting Started
  - type: text
    content: '$record.body'
    props: { format: markdown }
  - type: kbd
    keys: ['⌘', 'K']
```

## `text`

Headings, paragraphs and quotations are all `text` with a different `element`. Reference: shadcn/ui Typography. `props.format: markdown` renders `content` as sanitised HTML, so record-supplied Markdown cannot run a script. For a whole page from a Markdown file, use the page-level `markdown` property instead.

`element: code` is plain inline code, with no highlighting; use the `code` type for a block. `element: kbd` is one key inside a sentence; use the `kbd` type for a shortcut.

:::details When a `text` draws nothing

- A reference that resolves to nothing (an empty `$record` field, `$app.version` with no version declared) draws no element. Give it an `id`, a `role` or `aria-live` to keep it for a script to fill.
- `content: ""` draws the element, empty.

:::

<!-- sovrium:options type:text -->

## `code`

A highlighted block with a frame, a copy button and optional line numbers. Reference: shadcn/ui Code Block; the copy control is shadcn/ui Button. `filename` gives a file frame, and `output` a terminal frame:

```yaml
components:
  - type: code
    props: { language: yaml }
    filename: hello-world.yaml
    content: |
      name: hello-world
      pages:
        - name: home
          path: /
  - type: code
    props: { language: bash }
    content: sovrium init hello-world
    output: |
      Created hello-world.yaml
      Run sovrium start hello-world.yaml to boot it.
```

The copy button copies the command only, never the `output`, the filename or the line numbers. With neither key, the frame follows the language: a `ts` block gets a file bar captioned `app.ts`. `codeFrame: none` removes the frame.

- `highlightLines` marks lines by the number the reader sees, counted from `startLine` (1 by default).
- `language: diff` marks `+` lines as added and `-` lines as removed. The copy keeps the signs.
- `wrap: true` wraps long lines; the copy keeps the original breaks.
- `size: sm` draws smaller text, and `variant: destructive` the error colour, for a failed command's output.

Style the parts with `classes`: `frame`, `caption` (the bar) and `copy`. `copy: rounded-full border` in `design.components.code` turns every copy button into a pill.

A `content` starting with a `$t:key` reads that key in the page language and keeps the text after it. When the whole `content` is one reference to an object or a list (`$record.fare`), the block prints it as indented JSON.

<!-- sovrium:options type:code -->

### A block built from an endpoint's rows

`contentFrom` writes one line per row of a read endpoint, then highlights the result:

```yaml
components:
  - type: code
    props: { language: http }
    contentFrom:
      endpoint: /api/admin/instance
      rowsKey: tables # items by default
      query: { limit: 4 }
      template: 'GET /api/tables/$record.name/records'
      empty: 'GET /api/tables/{table}/records' # shown when there are no rows
```

Rows are joined by a newline; set `separator: ', '` for an inline list. The endpoint is read with the reader's own access, and row values are always shown as text.

:::details When `contentFrom` is refused or empty

- With no rows and no `empty`, the block is empty.
- `content` or `children` beside `contentFrom` is refused. Keep one source.
- A `template` with no `$record.` reference is refused: every row would print the same line. A `$t:` key is accepted.
- A `contentFrom` inside a row template is refused.

:::

## `kbd`

A key or a shortcut, one keycap per key. Reference: shadcn/ui Kbd. `separator` is text between the caps, never a cap; without it the caps sit side by side.

```yaml
components:
  - { type: kbd, keys: ['⌘', 'K'] }
  - { type: kbd, keys: ['Ctrl', 'Shift', 'P'], separator: '+' }
  - { type: kbd, keys: ['g', 'i'], separator: 'then' }
```

Write a shortcut as `kbd`, not `code`: a code block offers to copy `⌘`.

<!-- sovrium:options type:kbd -->

## `toc`

A table of contents built from the page's headings. Reference: no shadcn counterpart. The link to the section being read is marked; style it with the `linkActive` part.

```yaml
- type: toc
  props: { sticky: true } # stays in view while the reader scrolls
  classes: { parts: { linkActive: text-primary } }
```

## `search-input`

A search box. `scope: page` searches your pages. `publishes` narrows every data component on its channel to the records a full-text search matches. Reference: shadcn/ui Input Group, Popover.

```yaml
- type: search-input
  publishes: { bindTo: contacts, param: q }
  minQueryLength: 2 # sends nothing shorter
```

The box searches 250 ms after the last keystroke; a pasted term or Enter searches at once. Clearing it removes the search. Indexing and weights are configured on the tables, not here.

:::details When a search box is refused or ignores a key

- Declaring neither `scope: page` nor `publishes`, or both, is refused at load. Choose one.
- `scope: subscribers` is refused at load. Use `publishes`.
- A key that belongs to the other role is ignored, with no error.

:::

<!-- sovrium:options type:search-input -->
