# Importing Design Tokens

> Bring tokens exported from a design tool back into the `design` key: the formats read, the command, and how the config is written.

Use when the person asks: "import our Figma colours", "use the tokens our designer sent", "bring the Penpot design tokens into the app", "sync our design file with the app".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system import tokens.json --config app.yaml               # what would change; writes nothing
sovrium design-system import tokens.json --config app.yaml --write       # write it, then review the diff in git
sovrium design-system import figma-modes/ --config app.yaml --from figma # one Figma Variables file per mode
```

## Constraints

- Without `--write` it only reports what would change. `--json` prints the report as one document.
- Formats read: a Claude Design system (`tokens.json`, or the project folder holding it); Figma Variables in DTCG form (one file, or a folder of one file per mode); Tokens Studio and Penpot (a folder of sets with `$themes.json`, or one file); Style Dictionary (the source tree); DTCG (a document, a `*.resolver.json`, or a folder with a `dark` file); CSS custom properties (`:root` and `.dark` rules, with a Tailwind `@theme` block); a `DESIGN.md` (the file, with `--from design-md`).
- The format is detected from the file's shape. Refused: a file that matches two formats; name one with `--from`.
- Refused: a URL. The import reads local files only and makes no network call; download the file first.
- Where each token goes, and what is left unmapped: **Design Token Mapping**.

## Constraints on writing the config

- With `--write`, a YAML or JSON config is patched on its `design` key only, after validation. Comments elsewhere in the file survive; a comment inside `design:` does not.
- A YAML config with no `design` yet gets it in `config/design.yaml`, named by one line of `app.yaml`. Importing again changes that file alone.
- A TypeScript config is never edited. The resulting `design` goes to a `design.json` beside it, and the command prints the two lines to paste: `import design from './design.json'` and `design,` in place of the inline `design: { … }` block. The sidecar holds your design merged with the import, so nothing is lost.
- Refused: an existing `design.json` that does not hold this config's design, never overwritten. Rename it.
- A `design` built with `$ref` is written through it: each change lands in the file that holds it, and the report names that file.
- Refused: a `$ref` partial outside the config's folder, by name. Move it inside.
- A run with nothing to change writes nothing, and a second `--write` changes nothing. It never removes a key.
- Every write goes through a temporary file, so an interrupted run never leaves a half-written config.
- Reworked pages come back with `--pages`: **Importing Designed Pages**.

## Prove it live

`sovrium design-system import tokens.json --config app.yaml` lists the colours it would add, then the same command with `--write` writes `design.colors` and names each file it wrote, and `sovrium validate app.yaml` passes.
