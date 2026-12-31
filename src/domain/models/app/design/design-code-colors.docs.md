# Code Block Colours

> `design.code.tokens` colours code blocks from the design's own palette, per syntax role, in both colour schemes.

Use when the person asks: "colour the code samples in our brand colours", "the comments in code blocks are hard to read", "match the code blocks to our theme".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  colors:
    lichen: '#4a6b5c'
    clay: '#9a3b1f'
  darkColors:
    lichen: '#a8b5ad' # used in the dark scheme
    clay: '#f0a487'
  code:
    tokens:
      comment: lichen
      keyword: clay
```

## Constraints

- Code blocks use `github-light` and `github-dark` by default, following the reader's colour scheme. A role you leave out keeps the default colour.
- `comment` paints comments.
- `keyword` paints keywords, storage words and operators (`export`, `const`, `=>`).
- `string` paints strings and regular expressions.
- `constant` paints numbers, constants, built-in types and JSON property names.
- `function` paints function, class and other declared names.
- `tag` paints tag names in markup and the keys of YAML (`name` in `name: crm`).
- `variable` paints variables and parameters.
- With `design.code` declared, every token carries a `tok-<role>` class you can target from CSS. The design-system bundle exports the roles too.
- Refused: a value that is not a colour name in `design.colors`.
- Refused: a colour under 4.5:1 against the code block, or the tint of a highlighted line, in either scheme. The error names the role, the scheme and the ratio. The light block is your `muted` colour; the dark block is near-black. Pick a darker colour, or a lighter `design.darkColors` value.
- Refused: `design.codeBlock`, which named a theme. Use `design.code.tokens`.

## Prove it live

`sovrium validate app.yaml` passes, then a code block's comments render in `#4a6b5c` in light mode and `#a8b5ad` in dark mode.
