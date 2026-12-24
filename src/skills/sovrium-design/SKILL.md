---
name: sovrium-design
description: 'Use when the visual system of a Sovrium app needs to be set or reviewed: the `design` block (colours, dark colours, fonts, spacing, radius, motion, logo, voice) and the keys `design.components`, `classes` and `className`. Use for a brand, a theme, tokens, dark mode, fonts, corners everywhere, restyling every button at once, "it looks like a template", tokens from a design tool, a DESIGN.md, or `sovrium design-system`. Not for one page''s layout or words (`sovrium-pages`), nor page weight (`sovrium-performance`).'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium design

There is no stylesheet to write: the look is the `design` block and its customisation keys.

## With only the edit operations

No operation changes the design. Say plainly you cannot change the look here. Call only the tools you were given.

## In a terminal: the loop

1. Read the brief: `sovrium design-system <config>` (principles, colour roles, voice).
2. Ask who the app is for, if unsaid.
3. Plan in tokens: 4 to 6 colours named for their role, light and dark; type steps; radius; one bold choice. A look the person names wins.
4. Edit `design`; style every instance of a type with `design.components`; remove the per-instance copies.
5. Run `sovrium validate`. Fix and repeat until it passes.
6. Check contrast at `/_admin/design-system/foundations`, then with `?scheme=dark`.
7. One browser pass: both schemes, 375, 768 and 1280 px, Tab through. Fix in one batch; at most one more pass.
8. A DESIGN.md is never edited by hand: regenerate it with `sovrium design-system <config> --format design-md --output DESIGN.md` after every `design` change (a pre-commit hook or CI). It keeps notes inside its narrative blocks, rewrites `.impeccable/design.json`, and leaves the briefs and PRODUCT.md alone.

Tokens from a design tool: `sovrium design-system import <file> --config <config>`, then `--write`. Components never come back.

Manual, in a terminal: `sovrium docs theming/design`, `sovrium docs theming/design-components`.

## The cascade

Later wins a conflict:

```
recipe  <  design.components  <  classes  <  props.className  <  focus floor
```

`design.components.<type>`: every instance of a type. `classes`: the parts of one instance. `props.className`: one instance's root.

## Rules

- There is no `theme` key: `sovrium validate` refuses it and names where each member goes.
- A colour value is one colour: hex, `rgb()`, `hsl()` or `oklch()`. Never `var()` or `color-mix()`.
- Declare a colour, size or font once in `design`, then use its utility (`bg-coral`). Never repeat a value on components.
- A `darkColors` name must already exist in `colors`. Check every pairing in both palettes.
- Sizes go in `typeScale.steps`, never `typeScale.families`. A web font needs a `url` and a `fallback`.
- Classes under `states.hover` take no `hover:` prefix.
- A mistyped part name paints nothing: check it first when a block does nothing.
- Never remove the visible focus ring.
- No eco or performance setting belongs in `design`.

## Report

Each finding: rule, where, scheme and width, smallest fix, confidence. End with `Decisions to record: <title — touches>` for a design character choice, or `Decisions to record: none`.

## References

- [references/review-checklist.md](references/review-checklist.md): every rule id, the report template, moving off `theme`.
- [references/tokens.md](references/tokens.md): planning tokens.
- [references/customisation-keys.md](references/customisation-keys.md): restyling components.
- [references/colour-and-dark.md](references/colour-and-dark.md): colour, dark mode.
- [references/type-and-rhythm.md](references/type-and-rhythm.md): type, spacing, motion.
- [references/voice-and-principles.md](references/voice-and-principles.md): voice, logo.
- [references/design-system-cli.md](references/design-system-cli.md): export, import.
- [references/design-options.generated.md](references/design-options.generated.md): every option.
- [references/sources.md](references/sources.md): sources.
