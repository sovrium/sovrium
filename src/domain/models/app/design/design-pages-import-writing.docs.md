# Writing an Imported Page

> How `sovrium design-system import --pages --write` writes a reworked page into a YAML, JSON or TypeScript config, or a config split with `$ref`, and when it refuses.

Use when the person asks: "write the designer's changes into app.yaml", "will the import keep my comments", "the import refused my TypeScript config", "preview the import before writing".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system import dashboard.figma.json --pages --config app.yaml --dry-run --json  # the report, nothing written
sovrium design-system import dashboard.figma.json --pages --config app.yaml --write
sovrium design-system import dashboard.figma.json --pages --config app.ts --write --sidecar   # a TypeScript structure change
```

## Constraints

- Without `--write` (or with `--dry-run`) nothing is written. The report lists each page's changes and what it refused. `--json` prints the report as one document.
- The whole config is validated before anything is written.
- JSON: the changed page entries are replaced.
- YAML: only the changed lines are rewritten, keeping comments and quoting. A move, addition or removal rewrites that page's entry.
- A page `--new-pages` adds to a YAML config gets a file of its own, `config/pages/<name>.yaml`. All the files are written, or none.
- TypeScript: edited in place, one string or number literal at a time, in the module that owns the page.
- In a config split with `$ref`, each value is written to the file that holds it, and every change in the report names its `file` and `pathInFile`.
- Removing a node that is a whole included file removes the include line, never the file.

## Constraints on refused writes

- A TypeScript value that is computed (a helper's return, an expression, an imported constant): refused with the file and line to edit by hand.
- A TypeScript structure change (a move, an addition, a new class): refused whole. Pass `--sidecar` to write the page to `<name>.page.json` instead; the command prints the import line to add.
- A fragment several pages include, drawn differently on two boards: refused, naming the file.
- A `$ref` file outside the config's folder: refused by name.
- A write that would fail `sovrium validate`: refused with the validator's finding.

## Prove it live

After `--write`, `git diff app.yaml` shows only the changed lines of the edited page, its comments intact, and `sovrium validate app.yaml` passes.
