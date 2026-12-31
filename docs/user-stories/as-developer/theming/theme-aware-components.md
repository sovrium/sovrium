# Theme-Aware Components

> **Feature Area**: Theming - Component Token Consumption
> **Schema**: `src/domain/models/app/design/colors.ts`, `src/domain/models/app/design/code-block-service.ts`, `src/infrastructure/css/styles/component-layer-generators.ts`
> **E2E Specs**: `specs/theming/theme-aware-components/`

---

## Overview

Sovrium's CSS compiler emits an `@layer components` block, but a prestyled component does not take its colour from it.

The prestyled-by-default recipes — `button-default-classes.ts`, `input-default-classes.ts` and their siblings — emit arbitrary-value utilities of the form `bg-[var(--sv-primary,…)]`, and those land in `@layer utilities`. Tailwind v4 declares `@layer theme, base, components, utilities`, so on every property both set, the recipe wins and the component-layer rule is inert.

### What that leaves

| Rule                                | Status          | Why                                                                                |
| ----------------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| `input, select, textarea`           | **Live**        | A standalone form field carries no class at all, so nothing competes with it       |
| `.form-page`, `.form-page > form`   | **Live**        | The standalone form shell has no recipe                                            |
| `.form-title`, `.form-description`  | **Live**        | Same                                                                               |
| `.form-page .form-description`      | **Live**        | Scoped negative margin; the embedded path's own `mt-2` deliberately overrides it   |
| `.form-group-label`                 | **Partly live** | Its type utilities are shadowed; its border and padding are not                    |
| `.btn-icon`                         | **Partly live** | `p-0` and `h-9` lose to the recipe; `w-9` survives, because no recipe sets a width |
| `.card`, `.badge`, `.badge-*`       | Shadowed        | Recipe sets every property they do                                                 |
| `.btn`, `.btn-primary` … `.btn-fab` | Shadowed        | Same                                                                               |
| `.container-page`, `.modal-*`       | No rule         | No renderer emits the class                                                        |
| `.toast`, `.nav`, `.sidebar`        | No rule         | Same                                                                               |
| `.data-table th`, `.alert-*`        | No rule         | Same                                                                               |

### The class tokens stay, even where the rules go

`variantFromButtonClassName` (`src/presentation/render/registry/interactive-prestyle-builders.ts`) reads the `btn-*` token off the author's `className` to decide which recipe to apply, and the style processor MINTS the same token for a button configured with a `variant` property. So `btn-destructive` is an input to the renderer, not decoration left over from the rule. Deleting the rule is cascade-safe; deleting the class from the DOM would silently unstyle every button styled the className way, while the stylesheet still looked correct.

---

## US-THEMING-THEME-AWARE-COMPONENTS-001: Component Base Styles And Variants

**As a** developer,
**I want to** know which component-layer rules actually paint something and which are shadowed by a recipe,
**so that** I know which class to restyle, and a design token I declare still reaches every component that uses it.

### Configuration

```yaml
design:
  colors:
    primary: '#7c3aed'
  darkColors:
    primary: '#22d3ee'

tables:
  - id: 1
    name: leads
    fields:
      - { id: 1, name: email, type: email, required: true }
      - { id: 2, name: company, type: single-line-text }
      - id: 3
        name: platform
        type: single-select
        options:
          - { value: shopify, label: Shopify }
          - { value: woocommerce, label: WooCommerce }

forms:
  - id: 1
    name: contact
    title: Contact Sales
    description: We reply within one business day.
    submitTo: { table: leads }
    fieldGroups:
      - { label: Your details, fields: [email, company, platform] }
    fields:
      - { kind: table-field, column: email }
      - { kind: table-field, column: company }
      - kind: table-field
        column: platform
        label: Which platform?
        placeholder: Choose a platform
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                     | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-COMP-001                 | A rendered button keeps the `btn-*` token its variant was derived from                                                                                                                        | ✅     |
| APP-THEME-COMP-002                 | A design colour reaches every button that uses it, with no per-component config                                                                                                               | ✅     |
| APP-THEME-COMP-003                 | `.btn-icon` makes a button as wide as it is tall regardless of its label                                                                                                                      | ✅     |
| APP-THEME-COMP-004                 | The `input, select, textarea` rule paints a form field that carries no class of its own                                                                                                       | ✅     |
| APP-THEME-COMP-005                 | A page-level input is painted by its recipe instead, because utilities outrank components                                                                                                     | ✅     |
| APP-THEME-COMP-006                 | `.form-page` draws the standalone form shell, centred and bounded                                                                                                                             | ✅     |
| APP-THEME-COMP-007                 | `.form-page > form` draws the card the fields sit in                                                                                                                                          | ✅     |
| APP-THEME-COMP-008                 | `.form-title` and `.form-description` carry the standalone form's type hierarchy                                                                                                              | ✅     |
| APP-THEME-COMP-009                 | The description tightens under the title on a standalone page only                                                                                                                            | ✅     |
| APP-THEME-COMP-010                 | `.form-group-label` rules a field group off from the fields under it                                                                                                                          | ✅     |
| APP-THEME-COMP-011                 | Dark mode repaints a rendered component from the app's dark tokens                                                                                                                            | ✅     |
| APP-THEME-COMP-012                 | A hosted form's select is drawn like the text input beside it: same height and text inset, a chevron in place of the browser's own arrow, and its placeholder muted until an option is chosen | ✅     |
| APP-THEME-COMP-013                 | A native select draws exactly one chevron with its value kept clear of it, and a multi-select stays without one                                                                               | ✅     |
| APP-THEME-COMP-014                 | A compact select reserves proportionate room for a smaller chevron, and a full-height native select keeps its own 16px glyph                                                                  | ✅     |
| APP-THEME-COMP-VARIANTS-REGRESSION | The surviving component-layer rules paint what nothing else does                                                                                                                              | ✅     |

The page-level input's corner is read off the token contract (`rounded-lg`, the `--radius` step) rather than a literal; the form field's element rule is `rounded-md`, one rung below (`APP-THEME-COMP-005`).

`select.native` is drawn on shadcn/ui's `NativeSelect` anatomy: the `<select>` turns native drawing off in its own recipe, and the chevron is a 16px glyph drawn beside it in the wrapper, so the shared component-layer select rule leaves it alone. A multi-select gets no chevron by either route, and the compact pager select, on the shared rule, keeps its 12px background chevron inside an end inset of at most 24px.

The button and badge VARIANTS are owned by `US-THEMING-THEME-AWARE-COMPONENTS-002`, which exercises them through the schema property the renderer reads.

### Implementation References

- **Component layer**: `src/infrastructure/css/styles/component-layer-generators.ts` → `buildFormShellRules()`, `buildInputClasses()`, `generateLayoutRules()`
- **Variant derivation**: `src/presentation/render/registry/interactive-prestyle-builders.ts` → `variantFromButtonClassName`
- **Class minting**: `src/presentation/render/styling/style-processor.ts` → `COMPONENT_TYPE_CLASS_MAP`, `variantClass`
- **Recipes that shadow the component-layer rules**: `src/presentation/design/button-default-classes.ts`, `src/presentation/design/input-default-classes.ts`
- **Standalone form renderer**: `src/presentation/render/forms/form-renderer.tsx`
- **Dropdown chrome** (`APP-THEME-COMP-012`, `-013`): a hosted form's single choice is the design system's Select, its trigger classes from `src/presentation/design/select-default-classes.ts` → `computeSelectTriggerClasses()` (drawn by `src/presentation/islands/parts/choice-select.tsx`), measured against the unclassed text input beside it, which the `input, select, textarea` element rule in `generateElementRules()` paints; a `select.native` takes its class string from `src/presentation/render/elements/native-select.tsx` → `CONTROL_CLASSES`

---

## US-THEMING-THEME-AWARE-COMPONENTS-002: Component Schema Enhancements

**As a** developer,
**I want to** override theme-derived component styles per instance and configure button, badge, and alert components with semantic schema properties,
**so that** individual component instances can deviate from the global theme and I can express intent through declarative configuration.

### Configuration

```yaml
pages:
  - name: actions
    path: /actions
    components:
      - type: button
        content: Save Changes
        variant: default
        size: default
        loading: false
      - type: button
        content: Delete Account
        variant: destructive
        size: lg
      - type: badge
        content: Active
        badgeVariant: default
      - type: badge
        content: v2.1.0
        badgeVariant: outline
      - type: alert
        alertVariant: success
        content: Payment processed successfully.
      - type: alert
        alertVariant: warning
        content: Your subscription expires in 3 days.
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                        | Status |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-OVERRIDE-001            | `className` on a `.card` element adds/overrides theme-derived classes                                            | ✅     |
| APP-THEME-OVERRIDE-002            | `style` attribute provides inline CSS that overrides theme tokens                                                | ✅     |
| APP-THEME-OVERRIDE-003            | Arbitrary Tailwind values (`bg-[#custom]`) override theme tokens                                                 | ✅     |
| APP-THEME-OVERRIDE-004            | Specificity: inline style > arbitrary value > className > theme token > fallback                                 | ✅     |
| APP-THEME-OVERRIDE-005            | Responsive overrides (`md:bg-red-500`) work on theme-aware components                                            | ✅     |
| APP-THEME-OVERRIDE-006            | A class list with a stray quote still paints every other class on the page, and the config still validates       | ✅     |
| APP-THEME-SCHEMA-ENH-REGRESSION-2 | A typo in one class list leaves the rest of the page styled                                                      | [ ]    |
| APP-THEME-BTN-ENH-001             | `variant: 'default'` applies primary background and foreground colors                                            | ✅     |
| APP-THEME-BTN-ENH-002             | `variant: 'destructive'` writes its label in the destructive colour, on a tint of it (base-nova)                 | ✅     |
| APP-THEME-BTN-ENH-003             | `variant: 'outline'` applies border with transparent background                                                  | ✅     |
| APP-THEME-BTN-ENH-004             | `variant: 'secondary'` applies secondary background and foreground colors                                        | ✅     |
| APP-THEME-BTN-ENH-005             | `variant: 'ghost'` renders transparent with hover background                                                     | ✅     |
| APP-THEME-BTN-ENH-006             | `variant: 'link'` renders as styled text link with underline on hover                                            | ✅     |
| APP-THEME-BTN-ENH-007             | `size: 'sm'` renders a compact button; `size: 'lg'` renders a larger button                                      | ✅     |
| APP-THEME-BTN-ENH-008             | `size: 'icon'` renders a square button sized for icon-only content                                               | ✅     |
| APP-THEME-BTN-ENH-009             | `loading: true` shows a spinner inside the button and disables interaction                                       | ✅     |
| APP-THEME-BTN-ENH-010             | `size: md` on a button, toggle, toggle group, progress bar or avatar is refused at boot, naming `size: default`  | ✅     |
| APP-THEME-BADGE-ENH-001           | `badgeVariant: 'default'` applies primary background with primary-foreground text                                | ✅     |
| APP-THEME-BADGE-ENH-002           | `badgeVariant: 'secondary'` applies secondary background and foreground                                          | ✅     |
| APP-THEME-BADGE-ENH-003           | `badgeVariant: 'destructive'` applies a translucent destructive tint under destructive ink, never the solid fill | ✅     |
| APP-THEME-BADGE-ENH-004           | `badgeVariant: 'outline'` applies border with transparent background                                             | ✅     |
| APP-THEME-ALERT-ENH-001           | `alertVariant: 'default'` applies standard card background and foreground                                        | ✅     |
| APP-THEME-ALERT-ENH-002           | `alertVariant: 'destructive'` applies destructive color tokens (bg, text, border)                                | ✅     |
| APP-THEME-ALERT-ENH-003           | `alertVariant: 'warning'` applies warning color tokens                                                           | ✅     |
| APP-THEME-ALERT-ENH-004           | `alertVariant: 'info'` applies info color tokens                                                                 | ✅     |
| APP-THEME-ALERT-ENH-005           | `alertVariant: 'success'` applies success color tokens                                                           | ✅     |

### A typo costs its own class, not the page (`APP-THEME-OVERRIDE-006`)

A `className` whose unquoted YAML value ends in a stray `'` — `text-[37px] font-semibold'` — validates. Every other class on the page still paints, the typo'd token alone may go unstyled, and `sovrium validate` accepts the config — a stray character in a class list is a typo the browser tolerates too.

### Implementation References

- **CSS Architecture**: Tailwind's utility-first specificity model handles per-instance overrides by design. Theme tokens are applied in `@layer components`, which has lower specificity than utility classes.
- **Schema**: `src/domain/models/app/pages/components/index.ts` → `variant` (ButtonVariantSchema), `size` (ComponentSizeSchema), `loading`, `badgeVariant` (BadgeVariantSchema), `alertVariant` (AlertVariantSchema)
- **Schema**: `src/domain/models/app/pages/components/shared-schemas.ts` → `ButtonVariantSchema`, `BadgeVariantSchema`, `AlertVariantSchema`

---

## US-THEMING-THEME-AWARE-COMPONENTS-003: Form And Disclosure Component Enhancements

**As a** developer,
**I want to** configure input, accordion, and tabs components with semantic schema properties (`inputType`, `accordionType`, `defaultOpen`, `tabsOrientation`, `defaultTab`),
**so that** I can select the appropriate HTML input type, control disclosure behavior, and manage tab layout declaratively.

### Configuration

```yaml
pages:
  - name: profile-form
    path: /profile
    components:
      - type: input
        props:
          placeholder: you@example.com
        inputType: email
      - type: input
        props:
          placeholder: Enter password
        inputType: password
  - name: faq
    path: /faq
    components:
      - type: accordion
        accordionType: single
        defaultOpen:
          - general-info
        children:
          - type: container
            props:
              id: general-info
            children:
              - type: text
                element: h3
                content: What is Sovrium?
              - type: text
                content: Sovrium is a configuration-driven application platform.
  - name: settings
    path: /settings
    components:
      - type: tabs
        tabsOrientation: horizontal
        defaultTab: account
        panels:
          - id: account
            label: Account
            body: Account settings panel content
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                       | Status |
| --------------------------- | ------------------------------------------------------------------------------- | ------ |
| APP-THEME-INPUT-ENH-001     | `inputType: 'text'` renders a standard text input (default)                     | ✅     |
| APP-THEME-INPUT-ENH-002     | `inputType: 'email'` renders an email input with browser email validation       | ✅     |
| APP-THEME-INPUT-ENH-003     | `inputType: 'password'` renders a masked password input                         | ✅     |
| APP-THEME-INPUT-ENH-004     | `inputType: 'number'` renders a numeric input with increment controls           | ✅     |
| APP-THEME-INPUT-ENH-005     | `inputType: 'tel'` renders a telephone input with appropriate keyboard hint     | ✅     |
| APP-THEME-INPUT-ENH-006     | `inputType: 'url'` renders a URL input with browser URL validation              | ✅     |
| APP-THEME-INPUT-ENH-007     | `inputType: 'search'` renders a search input with clear button                  | ✅     |
| APP-THEME-ACCORDION-ENH-001 | `accordionType: 'single'` allows only one item to be expanded at a time         | ✅     |
| APP-THEME-ACCORDION-ENH-002 | `accordionType: 'multiple'` allows multiple items to be expanded simultaneously | ✅     |
| APP-THEME-ACCORDION-ENH-003 | `defaultOpen` specifies which item IDs are expanded on initial render           | ✅     |
| APP-THEME-ACCORDION-ENH-004 | Clicking a collapsed item header expands its content panel                      | ✅     |
| APP-THEME-ACCORDION-ENH-005 | In single mode, expanding one item collapses the previously expanded item       | ✅     |
| APP-THEME-TABS-ENH-001      | `tabsOrientation: 'horizontal'` renders tab triggers in a horizontal row        | ✅     |
| APP-THEME-TABS-ENH-002      | `tabsOrientation: 'vertical'` renders tab triggers in a vertical column         | ✅     |
| APP-THEME-TABS-ENH-003      | `defaultTab` sets which tab panel is visible on initial render                  | ✅     |
| APP-THEME-TABS-ENH-004      | Clicking a tab trigger switches the visible tab panel                           | ✅     |
| APP-THEME-TABS-ENH-005      | Active tab trigger is visually distinguished, not merely marked aria-selected   | ✅     |
| APP-THEME-TABS-ENH-006      | Keyboard: arrow keys navigate between tabs, Enter/Space selects                 | ✅     |

> **`APP-THEME-TABS-005`** compares a computed-style fingerprint (colour, background, border widths and
> colour, weight, text-decoration) between the active and an inactive trigger and requires them to
> differ: the recipe is free to distinguish the active tab by underline, tone, weight or surface, but
> not by nothing. It also pins `data-active`, the attribute Base UI exposes the active state on.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` → `inputType` (InputTypeSchema), `accordionType` (AccordionTypeSchema), `defaultOpen`, `tabsOrientation` (TabsOrientationSchema), `defaultTab`
- **Schema**: `src/domain/models/app/pages/components/form-controls.ts` → `InputTypeSchema`, `AccordionTypeSchema`, `TabsOrientationSchema`

---

## US-THEMING-THEME-AWARE-COMPONENTS-004: Code Block Theme Token

**As a** developer building a documentation site,
**I want to** have every code block my app draws — a `code` component, a markdown fence, a code block in an ai-chat answer — to use shadcn/ui's default code colours, following the reader's colour scheme,
**so that** highlighted code is legible in both schemes on both CSS compile paths without my choosing, maintaining or auditing a syntax theme, and, when my site's code is its proof, coloured by role from my own design's colour tokens, with the same legibility floor.

### Overview

Code blocks are syntax-highlighted on the server by Shiki (see `US-PAGES-LAYOUT-MARKDOWN-PAGES-004`) and coloured by class, never by inline `style`, so the highlighted HTML survives the canonical `sanitizeRichTextHTML` allowlist. The colours are the ones shadcn/ui's own Code Block uses: **`github-light` in the light colour scheme and `github-dark` in the dark one**. The chrome follows the scheme with them, light under the light palette and near-black under the dark one, and every token, comments included, reaches 4.5:1 on that chrome in both schemes.

The stylesheet carries both halves on both compile paths, the native PostCSS one (`compiler.ts`) and the native-free one the binary uses (`native-free-compiler.ts`): the light half as `.tok-XXXXXX` rules, the dark half as `.tok-dark-XXXXXX` rules under the platform's dark selector.

### `design.codeBlock` is refused

`sovrium validate` and `sovrium start` reject a config naming `design.codeBlock` (`theme`, `darkTheme`; DEC-646, ADR-039), with a message saying the key has been removed and that code blocks use `github-light` and `github-dark`; the same config without it is accepted:

```yaml
design:
  colorScheme: system

pages:
  - id: docs
    name: docs
    path: /docs
    components: []
    markdown:
      file: content/docs.md
      layout: docs
```

Why one pair rather than a choice of theme: a per-app palette is a palette the engine has to floor for contrast theme by theme, and a dark theme pinned everywhere draws a near-black slab on every light page. Those reasons are against choosing a third-party THEME; they are not against an app colouring its code from its own design, which is what `design.code.tokens` below does.

### `design.code.tokens`: the code's colours, from the design

A site whose code is its main proof wants that code in its own colours. `design.code.tokens` maps a token ROLE to a colour token the design already declares, and the role paints in that token, in both schemes:

```yaml
design:
  colorScheme: system
  colors:
    clay: '#9a3b1f'
    forest: '#2f6b4f'
    lichen: '#4a6b5c'
  darkColors:
    clay: '#f0a487'
    forest: '#86c9a5'
    lichen: '#a8b5ad'
  code:
    tokens:
      comment: lichen
      keyword: clay
      string: forest
```

**The roles are the default pair's own colour slots**, one per colour `github-light` paints a token with, so a role means the same thing in every language the highlighter knows:

| Role       | What it paints                                                   |
| ---------- | ---------------------------------------------------------------- |
| `comment`  | comments                                                         |
| `keyword`  | keywords, storage words and operators (`export`, `const`, `=>`)  |
| `string`   | strings and regular expressions                                  |
| `constant` | numbers, constants, built-in types and JSON property names       |
| `function` | function, class and other declared names                         |
| `tag`      | tag names in markup and the keys of YAML (`name` in `name: crm`) |
| `variable` | variables and parameters                                         |

A role left out keeps the default pair's colour. The value is the NAME of a colour token (`clay`), never a literal, so the dark scheme follows the token's `darkColors` value the way every other surface of the app does; a token with no dark value is drawn in its light value in the dark scheme too. Once the key is declared, every token span of a role carries a stable class naming it (`tok-comment`, `tok-keyword`, …), whether or not that role was given a colour, so a stylesheet can target a role rather than a hex.

**The 4.5:1 floor holds, and a colour under it is refused, not corrected.** `sovrium validate` (and `sovrium start`) measures each declared role against the ground it is drawn on, in each scheme: the block itself (the light block is the design's `muted` colour, the dark one the fixed near-black chrome) and the tint an added or highlighted line lays over it. A role under 4.5:1 on either fails, naming the role, the scheme and the ratio it measured. The engine still floors the default pair's own colours, which nobody chose; it never moves a colour an author named, because a token drawn in a colour the design does not declare is a token that lies (DEC-1140).

With no `design.code`, nothing changes: the markup carries no role class and the stylesheet no role rule.

**Which scheme is "dark" is the platform's own answer.** The token cascade is keyed on `.dark` / `[data-theme='dark']`; the class is put on `<html>` by the no-FOUC boot script, emitted when a page declares a `theme-toggle` or the design configures `colorScheme`.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                               | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-THEME-CODEBLOCK-001          | With no `design.codeBlock`, a markdown fence is highlighted with `github-light` in the light scheme                                                                                                                                                                                     | ✅     |
| APP-THEME-CODEBLOCK-002          | With no `design.codeBlock`, the same fence repaints with `github-dark` in the dark scheme                                                                                                                                                                                               | ✅     |
| APP-THEME-CODEBLOCK-003          | The native PostCSS compile path emits both halves of the default pair                                                                                                                                                                                                                   | ✅     |
| APP-THEME-CODEBLOCK-004          | The native-free binary compile path emits both halves of the default pair                                                                                                                                                                                                               | ✅     |
| APP-THEME-CODEBLOCK-005          | Highlighted code is coloured by class, never by inline `style`, so it survives `sanitizeRichTextHTML`                                                                                                                                                                                   | ✅     |
| APP-THEME-CODEBLOCK-006          | In the dark scheme a code block sits on a dark chrome                                                                                                                                                                                                                                   | ✅     |
| APP-THEME-CODEBLOCK-007          | In the light scheme a code block sits on a light chrome                                                                                                                                                                                                                                 | ✅     |
| APP-THEME-CODEBLOCK-008          | In the dark scheme every token of a fence reaches 4.5:1 on its chrome                                                                                                                                                                                                                   | ✅     |
| APP-THEME-CODEBLOCK-009          | A config naming `design.codeBlock.theme: nord` is refused by `sovrium validate`, which says the key has been removed and names the default pair                                                                                                                                         | ✅     |
| APP-THEME-CODEBLOCK-010          | A config naming `design.codeBlock.darkTheme` alone is refused the same way                                                                                                                                                                                                              | ✅     |
| APP-THEME-CODEBLOCK-011          | The server refuses to start on a config naming `design.codeBlock.theme: github-dark`, and starts on the same config without it                                                                                                                                                          | ✅     |
| APP-THEME-CODEBLOCK-REGRESSION   | Code blocks draw the default light/dark pair on both CSS paths, legibly, and a config naming `design.codeBlock` is refused                                                                                                                                                              | ✅     |
| APP-THEME-CODEBLOCK-REGRESSION-2 | An author who still names a code-block theme is told the key has been removed                                                                                                                                                                                                           | ✅     |
| APP-THEME-CODEBLOCK-012          | In the dark scheme, a comment reaches 4.5:1 on the code block like every other token                                                                                                                                                                                                    | ✅     |
| APP-THEME-CODEBLOCK-013          | In the light scheme, every token (comments, keywords, keys) reaches 4.5:1 on the light code block                                                                                                                                                                                       | ✅     |
| APP-THEME-CODEBLOCK-REGRESSION-3 | A reader reads every token of a commented install guide, in the dark and the light scheme                                                                                                                                                                                               | [ ]    |
| APP-THEME-CODEBLOCK-014          | With a code block drawn one line part per source line, the default pair still repaints its tokens in the dark scheme at 4.5:1 or more, with no inline style                                                                                                                             | ✅     |
| APP-THEME-CODEBLOCK-015          | A `code` component and a markdown fence draw the default pair in both schemes, every token at 4.5:1 or more                                                                                                                                                                             | ✅     |
| APP-THEME-CODEBLOCK-016          | A code block in an ai-chat answer draws the default pair, legibly, in both schemes                                                                                                                                                                                                      | ✅     |
| APP-THEME-CODEBLOCK-017          | With `design.code.tokens` naming a colour token for `comment`, `keyword`, `string` and `tag`, a markdown fence paints each of those roles in its token's light value in the light scheme and its `darkColors` value in the dark scheme, every span of a role carrying that role's class | ✅     |
| APP-THEME-CODEBLOCK-018          | A role left out of `design.code.tokens` keeps the default pair's colour in both schemes, and its spans still carry the role's class                                                                                                                                                     | ✅     |
| APP-THEME-CODEBLOCK-019          | A `code` component and a code block in an ai-chat answer paint the declared roles in the same colours as a markdown fence                                                                                                                                                               | ✅     |
| APP-THEME-CODEBLOCK-020          | `sovrium validate` refuses a role whose light-scheme colour is under 4.5:1 on the light code block, naming the role, the light scheme and the measured ratio, and accepts the same config with a legible colour                                                                         | ✅     |
| APP-THEME-CODEBLOCK-021          | `sovrium validate` refuses a role whose colour clears 4.5:1 on the bare light block but not on the tint of an added or highlighted line                                                                                                                                                 | ✅     |
| APP-THEME-CODEBLOCK-022          | `sovrium validate` refuses a role whose dark-scheme colour (its `darkColors` value, or the light value kept in the dark scheme) is under 4.5:1 on the dark code block, naming the role and the dark scheme                                                                              | ✅     |
| APP-THEME-CODEBLOCK-023          | `sovrium validate` refuses an unknown role under `design.code.tokens`, listing the accepted roles, and a role whose value is not a declared colour token                                                                                                                                | ✅     |
| APP-THEME-CODEBLOCK-024          | With no `design.code`, no token span carries a role class, the stylesheet carries no role rule, and comments keep the default pair's colour                                                                                                                                             | ✅     |
| APP-THEME-CODEBLOCK-025          | A `code` component placed in a breakpoint's `responsive` children paints the declared roles like one placed in the page's own components, and is the same copyable command block                                                                                                        | ✅     |

### Implementation References

- **Removal**: `src/domain/models/app/design/removed-keys.ts` → the `design.codeBlock` refusal message
- **Default pair**: `src/domain/models/app/design/code-block-service.ts` → `DEFAULT_CODE_BLOCK_THEME`, `DEFAULT_CODE_BLOCK_DARK_THEME`
- **CSS generator**: `src/infrastructure/css/theme/code-block-styles-generator.ts` → the light rules, the dark-scheme arm and the contrast floors
- **Highlighter**: `src/infrastructure/markdown/shiki-highlighter.ts`, `src/infrastructure/markdown/chat-fence-highlighter.ts`
- **Every tree the page draws** (`-025`): `src/presentation/render/resolve/code-highlight-resolver.ts` highlights each `code` component before render; a block it does not reach falls through to the post-render splice in `src/presentation/render/resolve/component-code-highlighter.ts`, which writes no role class
- **Role colours** (`-017` … `-024`): `src/domain/models/app/design/design.ts` → `design.code`; the contrast refusal in `src/domain/models/app/design/design-validation.ts`; the role classes in the highlighter and the role rules in the CSS generator above

---

## Coverage Summary

| User Story                            | Title                                      | Spec Count            | Status   |
| ------------------------------------- | ------------------------------------------ | --------------------- | -------- |
| US-THEMING-THEME-AWARE-COMPONENTS-001 | Component Base Styles And Variants         | 13                    | Complete |
| US-THEMING-THEME-AWARE-COMPONENTS-002 | Component Schema Enhancements              | 23                    | Partial  |
| US-THEMING-THEME-AWARE-COMPONENTS-003 | Form And Disclosure Component Enhancements | 18                    | Complete |
| US-THEMING-THEME-AWARE-COMPONENTS-004 | Code Block Theme Token                     | 24                    | Partial  |
| **Total**                             |                                            | **78 + 4 regression** |          |
