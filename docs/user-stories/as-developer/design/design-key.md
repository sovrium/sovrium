# The Unified `design` Key

> **Feature Area**: Design — the app's design system in one config key
> **Schema**: `src/domain/models/app/design/index.ts` (`design`), `src/domain/models/app/design/design-validation.ts` (cross-key rules), `src/domain/models/app/design/removed-keys.ts` (the refusal messages for removed spellings)
> **E2E Specs**: `specs/design/design-key.spec.ts`
> **Decision**: [DEC-086](../../decisions.md), [DEC-128](../../decisions.md)

---

## Overview

Sovrium reads a config file and becomes an app. The author declares design tokens and composes pages from the component catalog — but nowhere can that author, or an agent building on their behalf, see the resulting design system as a **single authoritative artifact**. The consequence is drift: a page added next month guesses at spacing, invents a hex, picks a heading level by feel.

Tokens alone cannot close that gap, because three things a design system must carry need a home of their own:

| What               | What the key carries                                                                                                                                                                            | Why it is there                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Principles**     | `design.principles` — the reasoning the tokens follow, one short line each                                                                                                                      | The tokens alone say nothing of the reasoning behind them                                                   |
| **Voice and tone** | `design.voice` — `personality`, `pronoun`, `prefer` / `avoid`, and a `tone` per situation; the copy doctrine every app starts from stays in `docs/architecture/patterns/voice-and-microcopy.md` | It lets an AI write on-brand copy for a Sovrium app                                                         |
| **Usage rules**    | `design.colorRoles` — what a colour is FOR and what it pairs with — and the `guidance` a component template carries                                                                             | `design.colors` is an open record with no semantics: `primary: '#123456'` says nothing about when to use it |

`design` is one key holding all of it: the tokens as direct keys, the principles behind them, the app's voice and its tone per situation, and the usage rules that say what a colour and a component are FOR.

### There is no `theme` key — and a config that still declares one is TOLD where its value went

There is no token block and no `design.scales` (DEC-128): every member is a direct key of `design`, named for the decision it makes rather than the CSS property that renders it.

A bare `Unknown property 'theme'` names the offence and not the remedy, and sends a reader to the published schema to work out that `borderRadius` is `radius` — so a removed spelling reports its DESTINATION instead, one line per member, replacing the near-miss suggestion and the accepted-key list rather than joining them.

It rides the one shared decode boundary, which is what puts it in front of an author at boot, at `sovrium validate`, at `sovrium design-system`, and live in the dev journal the moment an old config is saved under `--watch`.

### Three face fields the renderer does not honour

`design.typeScale.families` carries three fields on each FACE that validate and then go nowhere.

- **`families.*.lineHeight` is fully inert.** `generateThemeFonts` emits `--font-{cat}`, `-style`, `-transform` and `-letter-spacing`, and reads `lineHeight` nowhere.
- **`families.*.size` and `.weights` are fully inert too.** Neither reaches the CSS variable layer, and `weights` reaches no `@font-face` rule, so `weights: [300, 400, 700]` loads no additional face.

`APP-DESIGN-008` pins this divergence.

**Competitive context**: the voice/tone split follows the Mailchimp content style guide's model — voice is constant, tone moves with the situation — and the five tone keys are the four moments `voice-and-microcopy.md` already names plus `destructive`. zeroheight and Supernova both put usage guidance beside tokens, but as a _second authoring surface_ synced from Figma; here it is declared once, in the config that already runs the app, so it cannot drift from what renders.

---

## US-DESIGN-DESIGN-KEY: The Unified `design` Key

**As a** developer configuring a Sovrium app,
**I want to** declare my design system — tokens, principles, voice, tone, and usage rules — in one `design` key,
**so that** a teammate or an AI agent building a new page is HANDED my design rules instead of inferring them from a palette of hex values.

### Configuration

```yaml
components:
  - name: section-header
    type: container
    # Guidance travels WITH the template, so a rename cannot half-apply
    # (`design.components` is the per-engine-type STYLE key, see `design-components.md`).
    guidance:
      usage: A titled band introducing a page section.
      when: Use above any section carrying more than three children.
      dont: Never nest one inside another — the heading levels collide.
    children:
      - type: text
        element: h2
        content: $title

design:
  colors:
    signature: '#6b7f5e'
    signature-fg: '#4a5c3f'

  principles:
    - Restraint over ornament
    - Colour is spent on error, and nowhere else

  voice:
    personality: [warm, direct, never condescending]
    pronoun: tu
    prefer:
      - 'Lead a CTA with its verb: Déployer, Enregistrer, Supprimer.'
      - Every empty state carries a guidance line naming the next action.
    avoid:
      - No exclamation marks in product chrome.
      - No emoji.
    tone:
      empty: Say what this is, then the one next action.
      loading: Say how long, and that they can leave.
      error: State the constraint, then offer two ways forward. Never accuse.
      success: One line, ending in a period. No fireworks.
      destructive: Name what is deleted, how many, and whether it is reversible.

  typeScale:
    # `families` names the faces; `steps` is the ladder. A step's `font` names a
    # key of `families`, and an unresolvable name is refused (APP-DESIGN-012).
    families:
      title:
        family: Bely Display
        fallback: Georgia, serif
      body:
        family: Inter
        fallback: system-ui, sans-serif
    steps:
      display:
        size: 6.5rem
        lineHeight: 1.05
        weight: 700
        letterSpacing: '-0.03em'
        font: title
      h1:
        size: 4.25rem
        lineHeight: 1.15
        weight: 700
        letterSpacing: '-0.02em'
        font: title
      h2:
        size: 2.5rem
        lineHeight: 1.2
        weight: 600
      h3:
        size: 1.75rem
        lineHeight: 1.3
        weight: 600
      h4:
        size: 1.375rem
        lineHeight: 1.4
      h5:
        size: 1.125rem
        lineHeight: 1.4
      h6:
        size: 1rem
        lineHeight: 1.4
      lead:
        size: 1.375rem
        lineHeight: 1.5
      body:
        size: 1.0625rem
        lineHeight: 1.6
      bodySmall:
        size: 0.9375rem
        lineHeight: 1.55
      caption:
        size: 0.8125rem
        lineHeight: 1.4
      overline:
        size: 0.75rem
        lineHeight: 1.3
        weight: 600
        letterSpacing: '0.08em'

  logo:
    src: /logos/sovrium-horizontal-dark.svg
    srcDark: /logos/sovrium-horizontal-light.svg
    alt: Sovrium
    clearSpace: Leave clear space equal to the height of the mark on all four sides.
    minWidth: 96px
    misuse:
      - Never re-colour the mark.
      - Never stretch, rotate or add effects.
      - Never place it on a busy photograph without a plate.

  imagery:
    principles:
      - Show the product working, never a metaphor for it.
      - A person in an image is doing their job, not posing.
    photography:
      - No stock photography.
      - Natural light only, with no grading toward a brand hue.
    iconSet: Lucide
    patterns:
      - A single paper-grain texture at 4% opacity, never more than one surface per screen.

  colorRoles:
    signature:
      usage: One accent per viewport, in the eyebrow. Never a data cell.
      pairsWith: signature-fg
```

`prefer` / `avoid` rather than `do` / `dont`: `do` is a reserved word, so `const { do } = voice` is a syntax error and every consumer would have to reach it by bracket access. The pair also reads the way copy guidance is usually tabled — _use this / not this_.

#### `zones` — the one key that describes routes

Every Sovrium app with more than one register has a zone map, and `design.zones[]` **is** it. A drift check (`scripts/drift/check-brand-zone-drift.ts`) evaluates this key to hold its coverage invariants: every declared route belongs to a zone, and every zone still governs a live route.

The zone map lives in the app's config: typed, decoded, and readable by the running instance. Nothing outside the config restates it.

```yaml
design:
  voice:
    pronoun: tu
    avoid:
      - No exclamation marks in product chrome.

  zones:
    - pattern: /admin/*
      zone: product
      voice:
        avoid:
          - No marketing superlatives behind auth.

    - pattern: everything else
      zone: marketing
```

**A zone is a `pattern`, a `zone` name and an optional `voice` — nothing else.** An app's character is carried by its `design` tokens, and nothing decides a per-zone accent allowance: a config writing `accentBudget` on a zone is refused with the fix spelled out — delete the key; nothing replaces it (APP-DESIGN-020) — and the current shape, including a zone still NAMED `marketing`, decodes (APP-DESIGN-021). The zone name decides nothing on its own.

**`zone: 'none'` is a RESERVED WORD** meaning "belongs to no zone". A route it governs counts as **covered** — the coverage assertion does not flag it — and the zone carries no voice. It is how an app says `/404` is a real route with no zone posture, rather than a route someone forgot to place.

**`zones[].voice` overrides per FIELD, never as a whole object.** A field declared in a zone replaces the same field of `design.voice` for routes that zone governs; an undeclared field inherits. Whole-object replacement would silently drop the overriding zone's `avoid` rules — and `avoid` is where the destructive guidance lives, so a zone that only needed a different pronoun would lose every refusal the app had written, with nothing anywhere saying so.

**`personality` is not overridable.** The four fields above are the whole override surface. `personality` is app IDENTITY rather than situational register: a zone that is a different personality is a different app, and every zone inherits the app's `personality` unchanged.

Zone entries rank by SPECIFICITY, not declaration order, which is why two entries claiming the same pattern are refused rather than resolved by position — equally specific patterns make the winner arbitrary, and the loser silently never applies.

**A declared foundation must reach the components that spend it, not merely the stylesheet.** `design.radius` and `design.elevation` are emitted as `--radius-*` and `--shadow-*`. Every recipe inlines an arbitrary value instead (`rounded-[var(--radius-base,4px)]`), so what decides a button's corner is whichever variable the recipe names. The failure of a recipe naming another variable is invisible zero-config, because the Design Token Drift gate holds each recipe's inline fallback equal to the platform default; it appears only once an author overrides. APP-DESIGN-009 holds this for the type ladder, APP-DESIGN-022 and APP-DESIGN-023 for the shape and depth axes, each booting the same app twice, with and without the declaration, because without that control an assertion cannot tell "the author's value arrived" from "the platform default happens to equal it".

The button rounds with base-nova's `rounded-lg` (`APP-DESIGN-SYSTEM-UI-KIT-006`), so `APP-DESIGN-022` declares `design.radius.lg`: a declared step decides the corner the recipe paints.

#### `density.default` — which step a page runs at

`design.density` declares a ladder of three steps.

`density.default` names the step every page runs at, and `byZone` overrides it for the zones it names:

```yaml
design:
  zones:
    - { pattern: /app/*, zone: workspace }
    - { pattern: everything else, zone: public }
  density:
    default: compact
    byZone:
      public: roomy
    steps:
      compact: { rowY: 5px, controlH: 36px, buttonH: 28px, gap: 7px, text: 11px }
      cozy: { rowY: 9px, controlH: 40px, buttonH: 32px, gap: 10px, text: 13px }
      roomy: { rowY: 15px, controlH: 44px, buttonH: 36px, gap: 16px, text: 14px }
```

**The resolution order is zone, then default, then `compact`.** A page whose declared `path` falls in a zone that `byZone` names runs at that zone's step; any other page runs at `default`; an app declaring neither runs at `compact`. The zone lookup reuses the zone map's own ranking — the most specific pattern wins and `everything else` comes last — so a page cannot sit in one zone for its voice and another for its density. A zone owns its pattern and every path below it, so a `/` pattern would govern the workspace too; the public zone is therefore the catch-all here.

**Every page states its step, including the default one.** `<html>` always carries `data-density`, `compact` included. An attribute written only when a step differs from the default would make "this page is compact" and "nothing chose a step for this page" read the same, and a reader of the DOM — a person, a test, an island — could not tell a decision from an absence.

**`steps` stays required.** An app choosing a step declares the ladder beside it, so the numbers a page runs at are readable in the config that chose them. The shipped values can be copied verbatim to change nothing but the step.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                          | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-001                | The removed top-level `theme` is refused, naming where every member went                                                                                                                                                                                                                                                                           | ✅     |
| APP-DESIGN-002                | The removed `design.theme` block is refused at its nested position too                                                                                                                                                                                                                                                                             | ✅     |
| APP-DESIGN-003                | `design.scales` is refused, naming the split and what has no replacement                                                                                                                                                                                                                                                                           | ✅     |
| APP-DESIGN-004                | A `design.colorRoles` entry documenting an undeclared colour is refused, listing the declared tokens                                                                                                                                                                                                                                               | ✅     |
| APP-DESIGN-005                | A `design.components` key that is not an engine component type is refused, naming the key                                                                                                                                                                                                                                                          | ✅     |
| APP-DESIGN-006                | A malformed colour-role key is NAMED rather than silently dropped                                                                                                                                                                                                                                                                                  | ✅     |
| APP-DESIGN-007                | An app whose design carries voice, principles and usage rules boots and serves unaffected                                                                                                                                                                                                                                                          | ✅     |
| APP-DESIGN-008                | A declared face `lineHeight` reaches no CSS variable: the property is accepted and deliberately inert                                                                                                                                                                                                                                              | ✅     |
| APP-DESIGN-009                | Every declared `design.typeScale` step emits `--text-{step}` and a working `text-{step}` utility                                                                                                                                                                                                                                                   | ✅     |
| APP-DESIGN-010                | The exported type scale reads largest-first, whatever order the steps were written in                                                                                                                                                                                                                                                              | ✅     |
| APP-DESIGN-011                | A mistyped type-scale step (`h7`) is refused and named, never silently dropped                                                                                                                                                                                                                                                                     | ✅     |
| APP-DESIGN-012                | A `design.typeScale.*.font` naming an undeclared face is refused, listing the declared faces                                                                                                                                                                                                                                                       | ✅     |
| APP-DESIGN-013                | A logo path that cannot resolve is refused; a root-relative one validates                                                                                                                                                                                                                                                                          | ✅     |
| APP-DESIGN-014                | The design-system export publishes the logo, the imagery rules and the type scale                                                                                                                                                                                                                                                                  | ✅     |
| APP-DESIGN-015                | Validating a config with the inert font fields passes and names `design.typeScale` as their replacement                                                                                                                                                                                                                                            | ✅     |
| APP-DESIGN-016                | An app declaring a zone map boots without changing what it renders                                                                                                                                                                                                                                                                                 | ✅     |
| APP-DESIGN-017                | A zone voice override that merely restates the app pronoun is refused, naming the entry                                                                                                                                                                                                                                                            | ✅     |
| APP-DESIGN-018                | A zone voice override is refused when the app declares no `design.voice`                                                                                                                                                                                                                                                                           | ✅     |
| APP-DESIGN-019                | Two zone entries claiming the same pattern are refused, naming the pattern                                                                                                                                                                                                                                                                         | ✅     |
| APP-DESIGN-020                | The removed `accentBudget` on a zone entry is refused, saying the fix is to delete the key                                                                                                                                                                                                                                                         | ✅     |
| APP-DESIGN-021                | A zone entry declaring only `pattern`, `zone` and `voice` is accepted, whatever the zone is named                                                                                                                                                                                                                                                  | ✅     |
| APP-DESIGN-022                | A declared `design.radius` step decides the corner a component recipe paints                                                                                                                                                                                                                                                                       | ✅     |
| APP-DESIGN-023                | A declared `design.elevation` level decides the shadow a component recipe casts                                                                                                                                                                                                                                                                    | ✅     |
| APP-DESIGN-024                | The retired `design.radius` key `DEFAULT` is refused, naming the replacement step                                                                                                                                                                                                                                                                  | ✅     |
| APP-DESIGN-025                | A radius scale of named steps is still accepted once `DEFAULT` is gone                                                                                                                                                                                                                                                                             | ✅     |
| APP-DESIGN-026                | Every page runs at the declared `design.density.default` step, on the document and on its table rows                                                                                                                                                                                                                                               | ✅     |
| APP-DESIGN-027                | A page runs at the compact step when the app declares no density                                                                                                                                                                                                                                                                                   | ✅     |
| APP-DESIGN-028                | A zone runs at its `design.density.byZone` step and every other page at the default                                                                                                                                                                                                                                                                | ✅     |
| APP-DESIGN-029                | A `design.density.default` step that is not on the ladder is refused, naming the path                                                                                                                                                                                                                                                              | ✅     |
| APP-DESIGN-REGRESSION         | An author can declare a design system, migrate off a removed key, and have every mistake named                                                                                                                                                                                                                                                     | ✅     |
| APP-DESIGN-DENSITY-REGRESSION | An app chooses its density step and every page runs at it                                                                                                                                                                                                                                                                                          | [ ]    |
| APP-DESIGN-030                | `design.badgeForm: outline-dot` draws every coloured option badge (the grid's status chip, a list item's badge, a kanban footer badge) as a transparent chip with an outline and a leading dot in the option colour                                                                                                                                | ✅     |
| APP-DESIGN-031                | With no `badgeForm` the grid keeps painting a coloured option as a filled chip with no dot (control)                                                                                                                                                                                                                                               | ✅     |
| APP-DESIGN-032                | Under `outline-dot` an option with no colour draws a neutral outline with no dot: the form never invents a hue                                                                                                                                                                                                                                     | ✅     |
| APP-DESIGN-033                | A colour value carrying anything after the colour (`rgb(…) url(…)`, `oklch(…); background: …`) is refused in `design.colors` and `design.darkColors`; the same colours written alone validate                                                                                                                                                      | ✅     |
| APP-DESIGN-034                | A type-scale step can declare a narrow-screen size and leading (`below: { sm: { size, lineHeight } }`), emitted as a media query on the step's own variable and carried into the token document; a step without it is unchanged                                                                                                                    | ✅     |
| APP-DESIGN-035                | A `below` key other than `sm`, or a narrow-screen size that is not in `px` or `rem` (a `clamp()`), is refused at validate, naming its path; `sm` sizes in `px` and `rem` validate                                                                                                                                                                  | ✅     |
| APP-DESIGN-BADGE-REGRESSION   | An app picks the outline-and-dot badge and every surface draws it (regression)                                                                                                                                                                                                                                                                     | [ ]    |
| APP-DESIGN-036                | An app that does not set `design.density.controls` to `scaled` draws its buttons, fields and selects at their built-in height and text size, even when it declares a density ladder whose `controlH` says otherwise                                                                                                                                | ✅     |
| APP-DESIGN-037                | Under `density.controls: scaled`, a button, a text field and a select are drawn exactly `controlH` high, and their text takes the size of the declared `typeScale` `body` step                                                                                                                                                                     | ✅     |
| APP-DESIGN-038                | Under `density.controls: scaled`, a menu item is at least `buttonH` high, a tab at least `controlH` and a sidebar entry exactly `controlH`, each with its text at the `body` step                                                                                                                                                                  | ✅     |
| APP-DESIGN-039                | Under `density.controls: scaled`, the buttons a confirmation dialog draws inside itself follow the scale too: they are small buttons, so they are `buttonH` high with their labels at the `bodySmall` step                                                                                                                                         | ✅     |
| APP-DESIGN-040                | Under `density.controls: scaled`, a page whose zone runs at another density step draws its controls at that step's `controlH`                                                                                                                                                                                                                      | ✅     |
| APP-DESIGN-041                | Under `density.controls: scaled`, a step whose `controlH` is below 24px is refused at validate, naming its path; the same ladder validates when controls are `fixed`                                                                                                                                                                               | ✅     |
| APP-DESIGN-042                | Under `density.controls: scaled`, the buttons components draw for themselves follow the scale at the size they are drawn at: a form's submit, a multi-step form's Next and a sign-in button are `controlH` high with `body` labels, a list's Load more `buttonH` high with a `bodySmall` label; under `fixed` all of them keep their built-in size | ✅     |
| APP-DESIGN-043                | Under `density.controls: scaled`, a step whose `buttonH` is below 28px is refused at validate, naming its path, because the extra-small button measures six sevenths of it; 28px validates                                                                                                                                                         | ✅     |
| APP-DESIGN-044                | Under `density.controls: scaled`, a date field is drawn exactly `controlH` high with its text at the `body` step, level with the text field beside it; under `fixed` it keeps its built-in height                                                                                                                                                  | ✅     |
| APP-DESIGN-045                | Under `density.controls: scaled`, a popover's trigger follows the scale at the size of the button it was declared with, and a reorderable list's grip follows it as the small button it is drawn as; under `fixed` they and a grid's View trigger keep their built-in size, the View trigger at the toolbar's 32px                                 | ✅     |
| APP-DESIGN-046                | Under `density.controls: scaled`, a toast's action, its Retry and its dismiss control are at least `buttonH` high, and the dismiss control at least `buttonH` wide; under `fixed` they keep the size they are drawn at                                                                                                                             | ✅     |
| APP-DESIGN-060                | An app that declares no `design.typeScale` draws every `text-*` step at shadcn/ui's default size and leading (Tailwind's ladder): `text-sm` 14px, `text-base` 16px, `text-2xl` 24px at the browser's 16px root; `text-2xs` stays 10px and `text-md` sits between `text-base` and `text-lg` at 17px                                                 | ✅     |

### A ladder that sizes the controls (`-036` … `-046`)

The density ladder carries a field height (`controlH`) and a small-button height (`buttonH`). By default only table rows and cells follow the step; `design.density.controls: scaled` opts an app into the rest. Every button, field, select, menu item, tab and sidebar entry then takes its height from the step its page runs at, `controlH` for an ordinary control and `buttonH` for a small one and for the minimum height of a menu item, and its padding and icons grow in proportion. Its text takes the `body` step of `design.typeScale` (`bodySmall` for a small control) when the step is declared, and keeps its own size when it is not. A button follows the scale wherever it is drawn and whoever draws it, at the size it is drawn at: a form's submit, a multi-step form's Next, a sign-in button and an alert dialog's buttons are default-size buttons and take `controlH`; the two buttons of the confirmation a button's `confirm` opens, and a list's Load more, are small and take `buttonH` (`-039`, `-042`). A date field stands level with the text fields beside it (`-044`). A control another component draws with a button recipe under its own anatomy slot follows the same rule: a popover's trigger is the button the author declared, so it takes that button's size, and a grid's View trigger and a reorderable list's grip are drawn as small buttons, so they measure in sevenths of `buttonH` (`-045`). A control inside an input group, such as a rich-text toolbar toggle or the remove control of a chat attachment, already measures in the group's unit. A toast's buttons are drawn with no button recipe, so they are given a minimum hit area instead: at least `buttonH` high, and the dismiss control at least `buttonH` wide (`-046`).

Still drawn at their built-in size under `scaled`, by decision: the switch, the toggle and the toggle-group item, the menubar trigger, the search box's result rows, and the two inline confirmations whose buttons are not drawn with the button recipe (the record drawer's, and the one a button's `confirm` opens when it is a plain message rather than an object), whose buttons take the small size's padding and text but not its height.

`fixed` is the default, and an app that does not opt in is served the same stylesheet as an app without the key, byte for byte (`-036`). Under `scaled`, a step whose `controlH` is below 24px is refused (`-041`), and so is one whose `buttonH` is below 28px, because the extra-small button measures six sevenths of it (`-043`); under `fixed` it still validates, because those numbers reach no control there.

```yaml
design:
  typeScale:
    steps:
      body: { size: 17px, lineHeight: 1.53 }
      bodySmall: { size: 15px, lineHeight: 1.47 }
  density:
    controls: scaled
    default: cozy
    steps:
      compact: { rowY: 8px, controlH: 44px, buttonH: 44px, gap: 8px, text: 15px }
      cozy: { rowY: 12px, controlH: 48px, buttonH: 44px, gap: 8px, text: 15px }
      roomy: { rowY: 16px, controlH: 56px, buttonH: 48px, gap: 16px, text: 17px }
```

### The engine's own text ladder (`-060`)

An app that declares no type scale draws its text with the engine's ladder, and that ladder is shadcn/ui's: the steps Tailwind names (`text-xs` to `text-6xl`) take Tailwind's default size and leading, the ones shadcn/ui's blocks are drawn against. The two steps only Sovrium has keep their place on a ladder that ascends strictly: `text-2xs` stays 10px, and `text-md` sits between `text-base` and `text-lg`, at 17px. Sizes are in `rem`, so a reader who raises the browser's text size raises every step. A declared `design.typeScale` step keeps the size its author wrote.

### One badge form, app-wide (`-030` … `-032`)

A grid's status chip, a list item's badge and a kanban footer badge are each drawn by their own island recipe, which `design.components.badge` does not reach. `design.badgeForm` names the form once for every surface that draws an option as a badge (DEC-184); `filled` is the default.

### A narrow-screen size per step (`-034`, `-035`)

A display or section rung often shrinks on phones. A step takes `below: { sm: { size, lineHeight } }`: the size in `px` or `rem` like the step's own, the leading a unitless ratio like the step's own. Below the `sm` breakpoint the step's own variable and leading take those values through a media query, so every element reading the step follows it, and the token document carries the narrow size beside the wide one. A step without `below` is unchanged. Any other breakpoint key, and any other unit, is refused at validate by its path (`-035`). Fluid `clamp()` sizes are not part of this and stay refused.

```yaml
design:
  typeScale:
    steps:
      display:
        size: 56px
        lineHeight: 1.25
        below:
          sm: { size: 40px, lineHeight: 1.4 }
      h1: { size: 44px, lineHeight: 1.15 }
```

### A colour value is exactly one colour (`-033`)

Every colour-typed design key (`colors`, `darkColors`, a ramp step, a colour role's `value` and `dark`) is written verbatim into the stylesheet every page loads. A colour value is a hex literal or ONE complete `rgb()`, `hsl()` or `oklch()` call whose arguments hold numbers, units and separators only, with nothing after its closing parenthesis. The import and a hand-written config get the same answer.

### Implementation References

- **Schema**: `src/domain/models/app/design/index.ts` composes twenty keys in four bands — colour, foundations, application, charter. There is no `theme` key at either position and no `design.scales`.
- **Cross-key rules**: `src/domain/models/app/design/design-validation.ts` holds them all (colour-role resolution, ramp-reference resolution, density-zone resolution, type-scale font resolution, and the four bundled zone rules), **bundled into the last existing `Schema.check`** in `src/domain/models/app/index.ts`. That file already carries ~17 chained filters, and each additional link pushes TypeScript's deep-instantiation depth over the limit and collapses `App` to `never` — a failure that surfaces only as every downstream consumer silently accepting anything.
- **Ordering**: the colour rules run FIRST. A role that names nothing is a more immediate problem than the value it points at, and reporting the value first sends the author to the wrong line.
- **One position**: there is no normalization pass. The tokens have a single position.
- **Open record keys, deliberately**: `design.colorRoles` keys on plain `Schema.String`. Effect v4's `Schema.Record` **deletes** an entry whose key fails the key schema — no error, under any option, including `onExcessProperty: 'error'`. A `ColorNameSchema` key would swallow `Signature:` and report the config valid. Resolving against the DECLARED palette is strictly stronger than a kebab-case pattern anyway. Where the vocabulary IS enumerable the set is closed instead and the trap is made inexpressible — `design.components` is a closed Struct over the engine types, and a template's guidance sits on the template (see `design-components.md`). This hazard is not confined to `design` — `ColorsConfigSchema` and `TranslationDictionarySchema` carry it too (DEC-086).
- **Refusal channel**: a removed spelling is refused at decode, and the message names the destination for every member rather than listing accepted keys. It rides the one shared decode boundary, so it reaches boot, `sovrium validate`, `sovrium design-system` and the `--watch` reload alike.
- **Density step**: a pure `resolveDensityStep(design, pagePath)` beside the density schema picks the step — `byZone` for the page's zone, else `density.default`, else `compact` — and the page renderer writes it as `data-density` on `<html>` for every page it serves. Every step is emitted behind its `[data-density]` selector, the author's ladder after the platform's.

---

## Coverage Summary

| User Story           | Title                    | Spec Count | Status  |
| -------------------- | ------------------------ | ---------- | ------- |
| US-DESIGN-DESIGN-KEY | The Unified `design` Key | 50         | Partial |
| **Total**            |                          | **50**     |         |
