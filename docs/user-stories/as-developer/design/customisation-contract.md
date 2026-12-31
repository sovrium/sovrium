# Customisation Contract — Restyling Under shadcn/ui's Names

> **Feature Area**: Design — the vocabulary an author restyles Sovrium's components with, and what happens when a spelling leaves it
> **Schema**: `src/domain/models/app/design/components.ts` (`design.components`), `src/domain/models/app/component-style.ts` (`classes`), `src/domain/models/app/tailwind-class-list.ts` (what a `className` may carry), `src/domain/models/app/design/removed-keys.ts` (refusals naming a replacement), `src/domain/models/app/pages/components/component-types/display/avatar.ts` (`AvatarSizeSchema`, the first variant value to take shadcn's literal)
> **E2E Specs**: `specs/design/customisation-contract.spec.ts`
> **Decision**: [ADR-045](../../../architecture/decisions/045-shadcn-as-the-design-system.md) (D5, D11, D12)

---

## Overview

An app restyles every component Sovrium draws from config alone, at four places: the `design` key's tokens, `design.components.<type>` (`parts`, `variants`, `states`, `replace`), a per-instance `classes` block, and `props.className`. The five stories beside this one specify each layer ([design-key](design-key.md), [design-components](design-components.md), [component-classes](component-classes.md), [component-classes-content-parts](component-classes-content-parts.md), [class-override](class-override.md)). This story specifies what they have in common, ADR-045 making shadcn/ui Sovrium's design system: **the words an author writes into those four places are shadcn's, and they are public API**.

Four vocabularies are public:

1. **the component literal** — `type`, and the key under `design.components` (`separator`, `sheet`, `item`, `empty`, `command`, `resizable`, …);
2. **the part key** — under `parts` and `classes`;
3. **the variant value** — under `variants`, and every enum value a component option takes (`size: default` where shadcn says `default`);
4. **the role utility** — the Tailwind colour utilities that read a design role (`text-muted-foreground`, `bg-card`, `bg-muted`, `bg-popover`, `ring-ring`, `text-primary-foreground`, `bg-destructive`), each reading the CSS variable shadcn's `globals.css` names (`--card`, `--muted-foreground`, `--ring`, …).

A Sovrium-only value with no shadcn twin (alert `warning`/`info`/`success`, button `fab`, `Tone`) is kept as an extension of the shadcn set; it is not part of what this story renames.

### What "public API" binds

A spelling in one of the four vocabularies never disappears silently. When one leaves the vocabulary it is **retired with a named replacement**, and the retirement is refused at the earliest point that can see it:

| What was retired                                   | Where it is refused                                                                                   | What the author reads                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A component literal (`type: …`)                    | At decode — `sovrium validate` and `sovrium start`                                                    | The message names the replacement literal                                |
| A `design.components` key                          | At decode                                                                                             | The message names `design.components.<replacement>`                      |
| A variant or option value                          | At decode                                                                                             | The message names the replacement value                                  |
| A part key                                         | At decode                                                                                             | The message names the replacement part                                   |
| A role utility inside `className`, `classes`, etc. | **Not at decode** — the schema cannot read a class string. At gate time, inside this repository only. | The upgrade guide's `Removed \| Replace with` row, and the release notes |

The last row is the contract's one known limit: **a retired role utility in a config outside this repository is not refused, and the element it styled silently loses its colour.** The only notice such an author gets is the upgrade guide row and the `BREAKING CHANGE:` line of the release. Inside the repository, the `Part Vocabulary` drift gate (below) refuses every survivor.

### The in-repository guard

`Part Vocabulary` (`scripts/drift/check-part-vocabulary.ts`, `--skip-part-vocabulary`) walks the authored trees — `src/templates/**`, `src/library/**`, `specs/**`, `src/admin/config/**`, `src/skills/**`, the YAML fences of `docs/user-stories/**`, `src/**/*.docs.md` and `src/docs/**` — and fails on any spelling listed in `scripts/lib/drift/retired-vocabulary.ts`, naming its replacement. It is not an E2E criterion: it is a repository gate with its own unit tests, and it cannot refuse a survivor outside the repository. That is why the acceptance criteria below test the decode-time refusals and the upgrade-guide row, which are what a stranger's config meets.

### Competitive context

shadcn/ui's own contract is the same one: its component names, slot names (`data-slot`), variant names and the `--background` / `--muted-foreground` variable family are what every shadcn-styled codebase writes against, and a rename there is a breaking change in its changelog. Adopting its spellings means an author who already knows shadcn already knows Sovrium's styling vocabulary — and an author who learned Sovrium's can read any shadcn example.

---

## US-DESIGN-CUSTOMISATION-CONTRACT: Restyle every component under shadcn/ui's names, and never lose a spelling silently

**As a** developer styling a Sovrium app,
**I want to** restyle every component from `design`, `design.components`, `classes` and `className` using shadcn/ui's component, part, variant and utility names,
**so that** what I know from shadcn applies unchanged, and when a name I used is retired I am told what replaced it instead of discovering a component that stopped looking right.

### Configuration

Under `design.components`, keyed by the shadcn literal:

```yaml
separator:
  parts:
    root: bg-border
```

A page's components, every one spelled as shadcn spells it:

```yaml
- type: separator
- type: avatar
  size: default
  label: Ada Lovelace
- type: text
  content: Last synced two minutes ago
  props:
    className: text-muted-foreground
- type: container
  props:
    className: bg-card ring-1 ring-ring rounded-lg p-4
```

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                                                                                             | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-CUSTOMISATION-001        | A config written entirely in shadcn's vocabulary validates: a `separator` component and its `design.components.separator` entry, an avatar sized `default`, and the role utilities `text-muted-foreground`, `bg-card` and `ring-ring` | ✅     |
| APP-DESIGN-CUSTOMISATION-002        | The role utilities paint from shadcn's variables: an element classed `bg-card` takes the colour `--card` resolves to, and one classed `text-muted-foreground` the colour of `--muted-foreground`                                      | ✅     |
| APP-DESIGN-CUSTOMISATION-003        | A retired component literal is refused when the config is validated, and the message names the shadcn literal that replaced it                                                                                                        | ✅     |
| APP-DESIGN-CUSTOMISATION-004        | A retired `design.components` key is refused when the config is validated, and the message names the `design.components` key that replaced it                                                                                         | ✅     |
| APP-DESIGN-CUSTOMISATION-005        | A retired variant value is refused when the config is validated, and the message names the shadcn value that replaced it                                                                                                              | ✅     |
| APP-DESIGN-CUSTOMISATION-006        | A retired role utility inside a `className` is not refused when the config is validated, and the upgrade guide carries the row that names its shadcn replacement                                                                      | ✅     |
| APP-DESIGN-CUSTOMISATION-REGRESSION | An author restyles components under shadcn's names, and every retired spelling is either refused with its replacement named or listed in the upgrade guide                                                                            | ✅     |

### Implementation Notes

- **Refusal shape.** A retired type or key is refused with a hint naming its replacement — never a warning, and ADR-039 D1's one-release deprecation window does not apply (ADR-045 D11). The house pattern is `design-key`'s refuse-and-name criteria (`APP-DESIGN-001`, `APP-DESIGN-002`): the replacement is named and the generic near-miss help is replaced, not joined. `drawer` and `calendar` are repurposed rather than retired (ADR-045 D5); the criteria here use `divider`, which is retired.
- **Every renamed spelling has two companions**: a `BREAKING CHANGE:` footer line plus one `Removed | Replace with` row in `src/docs/guides/upgrade-rollback.md`, probed by `Config Compatibility` for every decode-refusable row; and the renamed option's schema `description` names the shadcn term.
- **The spec file assembles its retired spellings at runtime.** The refusal fixtures must hold the OLD spelling, and `Part Vocabulary` reads `specs/**`, so a retired spelling written as a literal would fail the gate. This story's YAML fences carry only the current vocabulary for the same reason.
- **Not refused, by decision**: a retired role utility outside this repository. The silent colour loss is preferred to a runtime class-string scan; criterion 006 pins both halves — validation accepts the class, and the upgrade guide names its replacement.

### Implementation References

- **Contract**: [`docs/infrastructure/ui/shadcn.md`](../../../infrastructure/ui/shadcn.md) (the anatomy rule and the customisation contract)
- **Gate**: `scripts/drift/check-part-vocabulary.ts` + `scripts/lib/drift/retired-vocabulary.ts` (the retired set)
- **Refusals**: `src/domain/models/app/design/removed-keys.ts`, `src/domain/models/app/pages/components/component-types/retired-types.ts`
- **Upgrade guide**: `src/docs/guides/upgrade-rollback.md` (`sovrium docs guides-ops/upgrade-rollback`)
