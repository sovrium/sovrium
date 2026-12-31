# Code Blocks

> The `code` component: a highlighted block with a file or terminal frame, a copy button and line numbers, written out or built from an endpoint.

Use when the person asks: "show a code example with a copy button", "show a terminal command and its output", "highlight lines 3 to 5", "list the API address of every table".

## Operation

No operation ships for this yet: edit the config below.

## Config

`filename` gives a file frame, and `output` a terminal frame. Reference: shadcn/ui Code Block; the copy control is shadcn/ui Button.

```yaml
pages:
  - name: install
    path: /install
    components:
      - type: code
        props: { language: yaml }
        filename: hello-world.yaml
        content: |
          name: hello-world
          pages: []
      - type: code
        props: { language: bash }
        content: sovrium init hello-world
        output: Created hello-world.yaml # the copy button never copies it
      - type: code
        props: { language: http }
        contentFrom:
          endpoint: /api/admin/instance
          rowsKey: tables # items by default
          query: { limit: 4 }
          template: 'GET /api/tables/$record.name/records'
          empty: 'GET /api/tables/{table}/records' # shown when there are no rows
```

<!-- sovrium:options type:code -->

## Constraints on the block

- The copy button copies the command only, never the `output`, the filename or the line numbers.
- With neither `filename` nor `output`, the frame follows the language: a `ts` block gets a file bar captioned `app.ts`. `codeFrame: none` removes the frame.
- `highlightLines` marks lines by the number the reader sees, counted from `startLine` (1 by default).
- `language: diff` marks `+` lines as added and `-` lines as removed. The copy keeps the signs.
- `wrap: true` wraps long lines; the copy keeps the original breaks.
- `size: sm` draws smaller text, and `variant: destructive` the error colour, for a failed command's output.
- Style the parts with `classes`: `frame`, `caption` (the bar) and `copy`. `copy: rounded-full border` in `design.components.code` turns every copy button into a pill.
- A `content` starting with a `$t:key` reads that key in the page language and keeps the text after it.
- When the whole `content` is one reference to an object or a list (`$record.fare`), the block prints it as indented JSON.

## Constraints on `contentFrom`

- `contentFrom` writes one line per row of a read endpoint, then highlights the result. Rows are joined by a newline; set `separator: ', '` for an inline list.
- The endpoint is read with the reader's own access, and row values are always shown as text.
- With no rows and no `empty`, the block is empty.
- Refused: `content` or `children` beside `contentFrom`. Keep one source.
- Refused: a `template` with no `$record.` reference, since every row would print the same line. A `$t:` key is accepted.
- Refused: a `contentFrom` inside a row template.

## Prove it live

Open `/install` and click the bash block's copy button: the clipboard holds `sovrium init hello-world` alone. The third block lists one `GET` line per table you may read.
