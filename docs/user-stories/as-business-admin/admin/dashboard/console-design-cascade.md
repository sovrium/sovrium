# Console Design Cascade

> **Feature Area**: Native Admin Dashboard — the operator's `design` paints the Sovrium console
> **Schema**: `src/domain/models/app/design/console-design-cascade.ts` (`withOperatorDesignCascade`, `designCascadeKey`), `src/application/use-cases/admin/embedded-app-mount.ts` (`buildMount`), `src/infrastructure/css/versioned-css-path.ts` (`consoleCssHash`), `src/presentation/design/component-floor.ts` (`componentFloorFor`)
> **E2E Specs**: `specs/admin/dashboard/console-design-cascade.spec.ts`

---

## Overview

The Admin Dashboard is **Sovrium's** console. It is PREBUILT and version-locked to the binary, `admin: false` disables it so an operator can build their own, and its default design system can be **100% overridden but never removed**.

[ADR-022 A4](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) and [ADR-033 D4](../../../../architecture/decisions/033-apps-admin-first-class-embedded-app.md) set it: _"only the `design` key of the operator's own config cascades into the console … the Sovrium branded default applies wherever the operator configured nothing."_

### What cascades, and what does not

Fifteen `design` keys cascade, taken **whole**; five do not. The reasoning per family lives in [`DEC-126`](../../../decisions.md); the shape is:

| Cascades                                                                                                                                                                               | Does not cascade                 | Why not                                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `colorScheme`, `colors`, `darkColors`, `ramps`, `colorRoles`, `typeScale`, `spacing`, `radius`, `elevation`, `motion`, `breakpoints`, `density`, `baseline`, `codeBlock`, `components` | `zones`                          | A route map whose patterns name the OPERATOR's routes and match no console path — importing it leaves every console page zone-less. |
|                                                                                                                                                                                        | `logo`                           | Identity, not a token. The console **is** Sovrium.                                                                                  |
|                                                                                                                                                                                        | `voice`, `principles`, `imagery` | Authoring guidance for the operator's own surfaces; the console's writing is Sovrium's operator register.                           |

**The operator's SIZES reach the console too** ([`DEC-1689`](../../../decisions.md)). The console declares no `design`, so every family in the table above cascades whole, `spacing`, `density`, `typeScale.steps` and the size classes of `design.components` included: a compact or roomy host draws a compact or roomy console, and a host declaring no design draws it at the engine default (`-013` … `-015`).

**"Wherever the operator configured nothing" is a per-TOKEN guarantee, not an object merge.** `buildDefaultLayer` emits the reference token layer into every stylesheet before anything authored, so an undeclared token resolves to Sovrium's value in the console exactly as it does on an operator page. This is why a cascading key is taken whole and never deep-merged — and why deep-merging would in fact be wrong: `design.colors` is an open record, and the reference's 306 declarations include CSS `var()` chains `DesignColorsSchema` cannot hold.

### The operator can override everything and degrade nothing

`design.components` cascades without `replace: true` ([`DEC-1310`](../../../decisions.md)): in the console the operator's classes are layered on the console's recipe and never stand in its place. On the operator's own pages `replace` drops Sovrium's recipe outright, and the keyboard affordance survives anyway: `componentFloorFor` replays each recipe's own focus block **after** the operator's classes, in the console exactly as in the operator's app.

### Where the cascade is observable

For an app declaring `background: #ff0000`, `foreground: #0000ff`, `primary: #ff00ff`, `spacing.gutter: 3.5rem` and a compact density step of `13px`, the running console reads:

| Channel                                       | Value              | Verdict                                        |
| --------------------------------------------- | ------------------ | ---------------------------------------------- |
| `--sv-bg` / `--sv-fg` / `--sv-primary` (root) | the operator's     | **cascaded**                                   |
| `--spacing-gutter` (root)                     | `3.5rem`           | **cascaded** — a second emitter                |
| `--sv-density-row-y` (root)                   | `13px`             | **cascaded** — a third emitter                 |
| `--sv-bg-raised` (root)                       | `oklch(0.995 0 0)` | Sovrium reference (undeclared by the operator) |
| shell root background                         | the operator's     | **genuinely painted**                          |
| `body` background                             | `rgba(0, 0, 0, 0)` | **transparent — proves nothing**               |

The honest channels are the resolved role token, the inherited text colour, and a genuinely painted element; `body` is transparent, so an assertion on it holds whatever the cascade does. There are three emitters, so colours alone never prove spacing and density.

### The scheme follows the reader's system

An unset `design.colorScheme` is `system` for every app, and every page emits the head script (`needsColorSchemeScript`, `src/presentation/render/page/theme-color-scheme.ts`), so the console follows the reader's system without declaring a `design`, exactly as the host's own pages do. A host designed for light only declares `design.colorScheme: light`, and the console mounted in it follows. A reader chooses a scheme from the account menu (`-011`).

---

## US-ADMIN-DASHBOARD-CONSOLE-DESIGN-CASCADE: The Console Wears the Operator's Design and Keeps Sovrium's Floor

**As a** Sovrium operator with a design system of my own,
**I want to** have my colours, spacing, type ladder, density and component styling paint the Admin Dashboard too,
**so that** the console reads as part of my product rather than as a vendor's panel bolted onto it — while every token I did not declare stays Sovrium's, and nothing I declare can make the console unusable.

### Configuration

```yaml
name: console-cascade-app
auth:
  strategies:
    - type: emailAndPassword
design:
  colors:
    background: '#ff0000'
    foreground: '#0000ff'
    primary: '#ff00ff'
  spacing:
    gutter: 3.5rem
  density:
    steps:
      compact: { rowY: 13px, controlH: 41px, buttonH: 39px, gap: 17px, text: 19px }
      cozy: { rowY: 15px, controlH: 43px, buttonH: 37px, gap: 19px, text: 21px }
      roomy: { rowY: 17px, controlH: 45px, buttonH: 35px, gap: 21px, text: 23px }
  components:
    button:
      parts:
        root: tracking-widest
      replace: true
pages:
  - id: '1'
    name: home
    path: /
    components:
      - type: text
        element: p
        props:
          className: bg-background text-foreground
        content: Operator surface
```

The three colour keys are entries in `COLOR_TO_SV_TOKEN`, which is what makes them reach the console chrome at all — a non-role accent mints only `--color-<name>`, which the console never reads. The console does not carry `replace` (DEC-1310): `ADMIN-CONSOLE-DESIGN-CASCADE-004` proves that the operator's class reaches a console button, and its floor half restates what the recipe already carries there; the floor under `replace` is proven on the operator's own pages, by the `design-components` specs. The key stays in the configuration so this story keeps showing that it is dropped.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-CONSOLE-DESIGN-CASCADE-001        | The console shell resolves and paints the operator's colour tokens                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-002        | The anonymous console login page carries the operator's design before any session exists                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-003        | An inner Data surface carries the operator's design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-004        | An operator component class reaches a console button WITHOUT removing the accessibility floor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-005        | An app declaring no design renders the console in the Sovrium reference design                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-006        | The console chrome GEOMETRY is the console's own, whatever spacing step the operator declares: a 48px bar, a 16px bar gutter and its own body gutter (16px below 1024px, 24px from it up). The `design` key cascades; it does not lay the console out: an operator's `spacing.gutter: 3.5rem` describes THEIR surfaces, and reaching the chrome would take 112px off every grid in a console they do not own. Non-vacuous because the geometry is read in the SAME DOCUMENT where the operator's primary colour resolves to the loud value: either reading alone is satisfied by a cascade that never ran | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-007        | The operator page and the console agree on the resolved tokens, whatever their stylesheet URLs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-008        | The dark surface is reachable on every operational console family (the records grid, a detail list, a developer reference page and the shell root) on a host declaring no colour scheme. The light reading is the control: a console stuck in dark satisfies "dark is reachable" while being as broken as one stuck in light                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-009        | With nothing stored, the console follows the operator's system preference; a stored choice overrides it. Read in the one direction where the two disagree (stored light against an OS set to dark), because agreement passes on a build that never read storage at all                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-010        | The scheme is settled by a head script that precedes the stylesheet, so there is no flash of the wrong surface. The host's own page (same renderer, same head builder, declaring no scheme) carries the same script. The console inherits the engine default (an unset `colorScheme` follows the system) rather than carrying a default of its own                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-011        | The account menu's scheme choice (Light, Dark or System; the header carries no scheme control) is how a reader sets the stored scheme: choosing Dark repaints the console, records the choice under `theme`, and the choice survives a full page load; choosing Light afterwards repaints it light again, so the choice can always be undone                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-012        | A root-relative font stylesheet named under `design.typeScale.families` is linked at that same root address on console pages, the sign-in page included, never moved under `/_admin`: it answers 200 as CSS there and the browser applies it, while the page's own reference to the console root still lands on `/_admin`                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-013        | The operator's sizes reach the console as their colours and fonts do: in the document where the operator's primary colour and body font resolve, the operator's spacing step, density ladder and type-scale `body` step resolve to the values the operator declared, and a console button carries the height, padding and font-size classes the operator gave `design.components.button`, drawn at the operator's 24px                                                                                                                                                                                    | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-014        | On a host declaring no design, the console draws the engine's default scale: a console button is 32px high, its label at the size `text-sm` measures on the host's own pages                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-015        | On a host whose density sizes its controls (`controls: scaled`), the console draws its controls at the host's scale: at a roomy step a console button takes the host's 44px control height and its 16px body step, at a compact step its 30px control height and its 13px body step                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-CONSOLE-DESIGN-CASCADE-REGRESSION | An operator design paints the whole console without removing its accessibility floor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |

### Implementation References

- **The composition**: `src/domain/models/app/design/console-design-cascade.ts` — `withOperatorDesignCascade` returns the preset **by reference** when the operator declares nothing that cascades, so an undesigned instance keeps one set of console bytes, one cache entry and one `immutable` URL.
- **Where it is applied**: `buildMount` (`src/application/use-cases/admin/embedded-app-mount.ts`), once at boot. Per request would give the renderer, the hash and the CSS route three constructions that must be kept agreeing.
- **The stylesheet identity**: `consoleCssHash` folds `designCascadeKey`, which keys on **all fifteen** cascading keys rather than only those reaching an emitter today (`ramps` and `colorRoles` reach none). Over-keying costs a cache miss; under-keying serves one operator's `immutable`-cached console stylesheet for another's document.
- **The floor**: `componentFloorFor` (`src/presentation/design/component-floor.ts`). Not part of the cascade and not reachable by it.
- **Assert on computed style, never on pixels.** A cascade is a claim about resolved values; a screenshot answers it by proxy and churns on every unrelated design tweak. `getComputedStyle().getPropertyValue()` returns the resolved cascade value, which is the most direct statement of the mechanism.
- **Every positive assertion needs the reference control.** "The console is magenta" is also satisfied by a build that repainted it unconditionally. `ADMIN-CONSOLE-DESIGN-CASCADE-005` boots an app with no `design` at all; every other spec additionally reads `--sv-bg-raised`, a token the operator never declared.
