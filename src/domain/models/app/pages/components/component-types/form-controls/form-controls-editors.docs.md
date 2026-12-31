# Rich Text and Code Editors

> `rich-text-editor` writes formatted prose with only the marks you allow, and `code-editor` edits source text highlighted by its language; the enclosing form saves both.

Use when the person asks: "let me write the note with bold and links", "add tables to the article editor", "an SQL box with syntax colours", "only allow bold and italic".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: notes
    path: /notes/new
    components:
      - type: form
        endpoint: { url: /api/notes, method: POST, submitLabel: Save }
        children:
          - type: rich-text-editor
            name: body # a hidden input the form submits
            toolbar: [bold, italic, link, table] # [] keeps only the slash menu
          - type: code-editor
            name: query
            language: sql # an unknown language edits as plain text
            minLines: 6
            maxLines: 20
```

<!-- sovrium:options type:rich-text-editor -->

<!-- sovrium:options type:code-editor -->

## Constraints

- Neither editor saves on its own: the enclosing form's submit writes the value.
- An editor outside a form, or without `name`, is display only.
- Without `toolbar`, you get bold, italic, heading, list, link and code-block.
- Refused: a `toolbar` entry outside `bold`, `italic`, `strike`, `heading`, `list`, `ordered-list`, `code-block`, `blockquote`, `link`, `image`, `table`, `horizontal-rule`.
- `imageBucket` names where pasted images go; by default, the built-in system bucket.
- `value` is sanitised, so `$record.<field>` of stored rich text is safe.
- The grammars are `javascript`, `typescript`, `jsx`, `tsx`, `json`, `html`, `css`, `sql`, `markdown`, `python` and `yaml`.
- Refused at boot: `maxLines` below `minLines`.
- Reference: shadcn/ui Input Group.

## Prove it live

On `/notes/new`, the toolbar shows only bold, italic, link and table. Type a word, make it bold with the toolbar, then Save: the posted `body` holds `<strong>`.
