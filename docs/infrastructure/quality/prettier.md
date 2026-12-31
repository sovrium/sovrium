# Prettier — a runtime library of the binary, and the shared config

## Overview

**Package**: `prettier`
**Version**: ^3.10.3
**Purpose**: Formats output the SHIPPED BINARY writes for operators. It is no longer the repository's formatter: that is [`bun fmt`](./bun-fmt.md) ([ADR-049](../../architecture/decisions/049-bun-fmt-formatter.md))
**Full Reference**: https://prettier.io/llms.txt

Since 2026-10-23, Prettier has two roles here and neither is the gate:

1. **A runtime dependency** (`dependencies` in `package.json`), bundled into the compiled
   binary.
2. **The format of the config.** `.prettierrc.json` and `.prettierignore` are what
   `bun fmt` reads, and what an editor running the Prettier extension reads.

Never call Prettier to format a repository file from a script. Use `formatText` from
`scripts/lib/format.ts`, so the writer and the gate are the same program
([`bun-fmt.md`](./bun-fmt.md#writing-formatted-files-from-a-script)).

## Where the binary uses it

| Caller                                                                 | What it formats                                                                                                     | Why Prettier and not `bun fmt`                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/application/use-cases/server/static-content-generators.ts`        | the HTML `sovrium build` writes                                                                                     | `bun fmt` has no JavaScript API, and a compiled executable is not documented to reach it |
| `src/cli/commands/design-system/import-pages-write.ts`                 | the `<name>.page.json` sidecars of a design-system page import                                                      | same                                                                                     |
| `CLI-LIBRARY-BLOCKS-030` (`specs/cli/commands/library-blocks.spec.ts`) | asserts that fragments `sovrium` writes into an operator's project are Prettier-clean at Prettier's DEFAULT options | the promise is about the operator's formatter, which is Prettier                         |

These callers pass their options in code and deliberately never call `resolveConfig`, so an
operator's stray `.prettierrc` cannot change a byte of the output (asserted in
`specs/cli/building-static.spec.ts`). Prettier's API reads nothing from disk on its own.

Removing Prettier from the binary is a product decision (ADR-049 D4), owned by the product
agents, not by tooling.

## The shared config

`.prettierrc.json`:

```json
{
  "semi": false,
  "trailingComma": "es5",
  "singleQuote": true,
  "tabWidth": 2,
  "useTabs": false,
  "printWidth": 100,
  "singleAttributePerLine": true,
  "plugins": ["prettier-plugin-tailwindcss"]
}
```

- `prettier-plugin-tailwindcss` stays a devDependency. `bun fmt --doctor` reports it
  removable because `bun fmt` sorts Tailwind classes itself, but an editor running the
  Prettier extension still loads it.
- The runtime callers above do NOT apply this file: they format with Prettier's defaults
  plus the options they pass.
- `.prettierignore` is the gate's ignore file. Its gitignore-shaped patterns, and the
  reasons behind each one, are written in the file itself.

## Editors

The Prettier extension (`esbenp.prettier-vscode`) with format-on-save keeps working: it
reads `.prettierrc.json`, and on this tree its output is byte-identical to `bun fmt`'s,
measured on 14,075 files. The one known difference is the quote style inside CSS
custom-property values ([`bun-fmt.md`](./bun-fmt.md#known-difference-from-prettier)).
`bun fmt` has no editor integration of its own yet; `--lsp` is "Not supported".

## References

- LLM-optimized: https://prettier.io/llms.txt
- Options: https://prettier.io/docs/en/options.html
- The repository formatter: [`bun-fmt.md`](./bun-fmt.md)
