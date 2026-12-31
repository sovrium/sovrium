---
name: 'sovrium-admin-dashboard'
description: 'Sovrium Native Admin Dashboard — the dogfooded operator console.'
colors:
  background: 'oklch(1 0 0)'
  foreground: 'oklch(0.145 0 0)'
  card: 'oklch(1 0 0)'
  card-foreground: 'oklch(0.145 0 0)'
  popover: 'oklch(1 0 0)'
  popover-foreground: 'oklch(0.145 0 0)'
  primary: 'oklch(0.205 0 0)'
  primary-foreground: 'oklch(0.985 0 0)'
  secondary: 'oklch(0.97 0 0)'
  secondary-foreground: 'oklch(0.205 0 0)'
  muted: 'oklch(0.97 0 0)'
  muted-foreground: 'oklch(0.52 0 0)'
  accent: 'oklch(0.97 0 0)'
  accent-foreground: 'oklch(0.205 0 0)'
  destructive: 'oklch(0.5 0.245 27.325)'
  border: 'oklch(0.922 0 0)'
  input: 'oklch(0.65 0 0)'
  ring: 'oklch(0.556 0 0)'
typography: {}
rounded:
  none: '0'
  sm: '0.375rem'
  base: '4px'
  md: '0.5rem'
  lg: '0.625rem'
  xl: '0.875rem'
  '2xl': '1.125rem'
  '3xl': '1.375rem'
  '4xl': '1.625rem'
  full: '9999px'
spacing: {}
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    rounded: '{rounded.lg}'
    padding: '0 0.625rem'
    height: '2rem'
  button-secondary:
    backgroundColor: '{colors.secondary}'
    textColor: '{colors.secondary-foreground}'
    rounded: '{rounded.lg}'
    padding: '0 0.625rem'
    height: '2rem'
  button-outline:
    backgroundColor: '{colors.background}'
    textColor: '{colors.foreground}'
    rounded: '{rounded.lg}'
    padding: '0 0.625rem'
    height: '2rem'
  button-destructive:
    textColor: '{colors.destructive}'
    rounded: '{rounded.lg}'
    padding: '0 0.625rem'
  input:
    textColor: '{colors.foreground}'
    rounded: '{rounded.lg}'
    padding: '0.25rem 0.625rem'
    height: '2rem'
  card:
    backgroundColor: '{colors.card}'
    textColor: '{colors.card-foreground}'
    rounded: '{rounded.xl}'
    padding: '1rem'
  badge:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.primary-foreground}'
    rounded: '{rounded.4xl}'
    height: '1.25rem'
  popover:
    backgroundColor: '{colors.popover}'
    textColor: '{colors.popover-foreground}'
    rounded: '{rounded.lg}'
---

<!-- sovrium:generated design-md. Regenerate with sovrium design-system --format design-md --output DESIGN.md. Write by hand only inside the sovrium:narrative blocks. -->

# Design System: sovrium-admin-dashboard

## Overview

This app is rendered by the Sovrium binary from its configuration, on shadcn/ui base-nova on Base UI, set in Geist unless its `design` key names another face.

The front matter above is normative: every colour, type role, radius and spacing step a page may use, under the token name pages write it with. The sections below say where each applies. The sidecar `.impeccable/design.json` carries what the front matter cannot: the dark value of each colour, the shadows, the motion and the breakpoints.

<!-- sovrium:narrative:begin section="overview" -->

### Creative North Star: "The Safe Place"

Sovrium does not have a look of its own, and that is the design decision. The binary ships shadcn/ui whole: its names, its anatomy, its neutral palette and Geist, read from a pinned registry snapshot, so that a page described in shadcn's words renders in shadcn's words and a human or an AI decodes it in one read (ADR-045). The console adds nothing of its own: it takes its colours, typeface, corners and sizes from the host app's `design`, and with none it draws at shadcn's defaults (DEC-1689). It is a professional operator's tool: data-dense at shadcn's own scale, and plain enough that someone who never read the config can finish any page's task. Plain language is the test; size is not. The operator should feel what VISION §8 asks for: calm, clear, in control.

The system is calm, quiet and unhurried. Surfaces sit close in value, nothing is coloured at rest, and nothing competes for the eye. It is dense and plain, at the measures of shadcn's `dashboard-01`, `sidebar-07` and `data-table`: 14px body and cell text, 12 or 13px secondary text, 24px page headings (20px on a phone), 32 to 36px controls (32px in a toolbar), rows about 40px tall and 32px sidebar items in a 256px sidebar whose groups fold. Few actions are visible at once, the rest behind one « More », and no target is under 24px. It is plain and factual: no ornament, no illustration, no gradient; data and labels carry the page. The confirmed anti-reference is SaaS dashboard theatre: gradients, glass, KPI tiles with coloured icons, emoji, confetti, marketing chrome inside the product.

### Key Characteristics

- One neutral ramp with zero chroma in both schemes; hue appears only to mean destructive, success, warning or info.
- Geist and Geist Mono, self-hosted and inlined, on the engine's ladder, which is Tailwind's: `text-sm` 14px, `text-base` 16px, `text-2xl` 24px.
- One radius token, `--radius`, from which every corner derives.
- Flat at rest: containers are edged by a 1px translucent ring, and a shadow means a layer is floating.
- Every default is a registry value, never a hand-typed one; a change of taste is a change of pin.

<!-- sovrium:narrative:end -->

## Colors

Each colour is a CSS custom property of the same name, painted through Tailwind utilities such as `bg-primary` and `text-muted-foreground`. The front matter gives its light value; the `.dark` scheme paints the dark value named beside it.

### Primary

- **primary** (`oklch(0.205 0 0)`, dark `oklch(0.922 0 0)`): The fill of the main action of a view, such as the primary button.
- **primary-foreground** (`oklch(0.985 0 0)`, dark `oklch(0.205 0 0)`): Text and icons on a `primary` fill.

### Secondary

- **secondary** (`oklch(0.97 0 0)`, dark `oklch(0.269 0 0)`): The fill of a secondary action.
- **secondary-foreground** (`oklch(0.205 0 0)`, dark `oklch(0.985 0 0)`): Text and icons on a `secondary` fill.

### Tertiary

- **accent** (`oklch(0.97 0 0)`, dark `oklch(0.269 0 0)`): The ground of a hovered or selected menu item or list row.
- **accent-foreground** (`oklch(0.205 0 0)`, dark `oklch(0.985 0 0)`): Text on an `accent` ground.

### Neutral

- **background** (`oklch(1 0 0)`, dark `oklch(0.145 0 0)`): The page ground.
- **foreground** (`oklch(0.145 0 0)`, dark `oklch(0.985 0 0)`): Running text on the page ground.
- **card** (`oklch(1 0 0)`, dark `oklch(0.205 0 0)`): The ground of a card.
- **card-foreground** (`oklch(0.145 0 0)`, dark `oklch(0.985 0 0)`): Text on a card.
- **popover** (`oklch(1 0 0)`, dark `oklch(0.205 0 0)`): The ground of menus, popovers and select lists.
- **popover-foreground** (`oklch(0.145 0 0)`, dark `oklch(0.985 0 0)`): Text on a `popover` ground.
- **muted** (`oklch(0.97 0 0)`, dark `oklch(0.269 0 0)`): Quiet grounds: table headers, disabled fields, a card footer.
- **muted-foreground** (`oklch(0.52 0 0)`, dark `oklch(0.708 0 0)`): Secondary text: descriptions, placeholders, captions.
- **border** (`oklch(0.922 0 0)`, dark `oklch(1 0 0 / 0.1)`): Dividers, and the edges of cards, tables and outlined buttons.
- **input** (`oklch(0.65 0 0)`, dark `oklch(1 0 0 / 0.4)`): The edge of a form field.
- **ring** (`oklch(0.556 0 0)`, dark `oklch(0.556 0 0)`): The focus ring.

### Status

- **destructive** (`oklch(0.5 0.245 27.325)`, dark `oklch(0.704 0.191 22.216)`): Errors and destructive actions, as text and as a tinted ground.

<!-- sovrium:narrative:begin section="colors" -->

A single ink-on-paper ramp carries everything at rest; four hues each carry exactly one meaning. The values are in the front matter and the bullets above; this list says what each role is for, under the name the console's own writing uses.

### Roles

- **Ink** (`foreground`): all body text, headings and icons on paper. The near-black that gives the console its contrast without reaching pure black.
- **Ink Primary** (`primary`): the primary button, the current sidebar item's text, default badges. A half-step lighter than Ink so a filled button reads as a surface, not a hole.
- **Paper on Ink** (`primary-foreground`): text on a filled primary.
- **Paper** (`background`, `card`, `popover`): the page, cards, popovers and dialogs. Pure white; depth is made by rings and the sidebar's off-white, never by tinting the page.
- **Sidebar Paper** (`--sidebar`): the sidebar column. One step off the page so the division reads without a heavy border.
- **Grey Wash** (`secondary`, `muted`, `accent`): secondary buttons, hover fills, the current sidebar item, muted panels. The only "fill" available at rest.
- **Inset Wash** (`--sv-bg-inset`): recessed areas such as code blocks and table group headers.
- **Grey Text** (`muted-foreground`): descriptions, helper text, placeholders, the second line of every "chrome plus guidance" pair. Darker than shadcn's registry value so it clears contrast on paper.
- **Grey Subtle** (`--sv-fg-subtle`) and **Grey Disabled** (`--sv-fg-disabled`): tertiary text and disabled states.
- **Hairline** (`border`): borders, dividers, table rules. Light enough to structure without drawing.
- **Input Edge** (`input`): the resting border of inputs and textareas. Deliberately darker than the hairline so an empty field is findable; this is one of the places the generator departs from the registry.
- **Focus Ring** (`ring`): the 3px ring at 50% alpha on any focused control.
- **Destructive** (`destructive`): the only red. At rest it appears as text on a 10% tint (destructive button, destructive badge); as a full fill only for a confirmed, irreversible action. Darkened from the registry's value for contrast on paper.
- **Success**, with its text shade: a status badge or a check mark on data. Never a confirmation message, which carries no colour.
- **Warning**, with its text shade: a status that needs attention but blocks nothing.
- **Info**, with its text shade: neutral notices that need no action.
- **Chart 1 to 5** (`--chart-1` to `--chart-5`): five greys for series. Charts are monochrome by default; a config may declare its own.

### Named Rules

**The Zero-Chroma Rule.** At rest, every surface, border and text is a grey. Chroma is a statement, and it says one of four things: destructive, success, warning, info. A hue used for emphasis, branding or delight is a defect. The one hue the registry itself ships at rest, the dark scheme's `sidebar-primary`, is shadcn's value and stays until the pin moves it.

**The One Registry Rule.** No default value is typed in this repository. A colour, radius or font is changed by moving the shadcn pin and re-pulling the snapshot; the accessibility floor the generator applies on top of the snapshot, listed in `ACCESSIBILITY_FLOOR` (`scripts/build/shadcn-registry-to-design-source.ts`), raises values to the WCAG 2.1 AA contrast minimum and is not a precedent.

<!-- sovrium:narrative:end -->

## Typography

**Body Font:** Geist Variable (with sans-serif)

**Mono Font:** Geist Mono Variable (with monospace)

The app declares no type ladder (`design.typeScale.steps`), so text keeps the platform's sizes, set with Tailwind's `text-*` utilities, in the faces named above.

<!-- sovrium:narrative:begin section="typography" -->

**Character:** One face, four weights, self-hosted and inlined into the stylesheet. Geist is neutral and slightly geometric; in the console it is set at shadcn's own sizes, so a screen holds a working set of rows. Hierarchy is made by weight and size alone; there is no second typeface, no italics-as-voice, no uppercase tracking in the chrome.

### Named Rules

**The Dense-Plain Rule.** Inside the console, running and cell text is `text-sm` (14/20) and secondary text is `text-xs` (12/16); a page heading is `text-2xl` (24/32), 20px on a phone. The console sets no sizes of its own: the host's `design` reaches it whole, and with none it reads the engine's ladder, which is Tailwind's. Type stays in `rem`, so a reader who raises the browser's text size gets larger text. A size between steps does not exist; pick the step.

**The One Face Rule.** Geist and Geist Mono, inlined, no CDN. The serif grace note was deleted in v0.18.1 and a test asserts the token layer contains no second family. Warmth lives in the type scale and spacing, not in a typeface.

<!-- sovrium:narrative:end -->

## Layout

Gaps and padding use Tailwind's spacing utilities (`p-4`, `gap-6`). A step the app names is in the front matter's `spacing`, written as its own utility.

### Breakpoints

- **sm** (from `40rem`)
- **md** (from `48rem`)
- **lg** (from `64rem`)
- **xl** (from `80rem`)
- **2xl** (from `96rem`)

<!-- sovrium:narrative:begin section="layout" -->

The console is a two-column shell: a sidebar on Sidebar Paper, edged by a Hairline, and a page column on Paper. The operator can fold the sidebar to an icon rail; below the `md` breakpoint it becomes a drawer that slides in from the left. The page header carries the sidebar trigger, the breadcrumb and search, and nothing else; page actions belong to the page. The light, dark and system scheme choice sits in the account menu at the foot of the sidebar.

Spacing stays on Tailwind's 4px scale. Containers hold readable widths by their content, not by one fixed maximum: a dialog is as wide as what it asks, and an alert dialog is narrower still. Grids are equal-column and fall to a single column below `md`.

Density is a three-step ladder, `compact`, `cozy` and `roomy`, that moves row padding, control height, gaps and row text together through the `--sv-density-*` variables. A page carries its step as `data-density` on `<html>`. The console declares no step of its own: the host's density reaches it, and with none its controls keep shadcn's built-in 32px and its sidebar entries 32px (28px for a nested entry).

### Named Rules

**The One Ladder Rule.** Density is chosen per app or zone, never per component. A table that wants more air is a zone at `cozy`, not a padding override on one table.

<!-- sovrium:narrative:end -->

## Elevation & Depth

Cards and panels sit flat on the page ground, edged by a hairline rather than lifted; a shadow lifts what floats over the page, such as a menu, a select list or a dialog.

### Shadow Vocabulary

- **sm** (`box-shadow: 0 1px 2px rgb(0 0 0 / 0.08)`)
- **md** (`box-shadow: 0 4px 12px rgb(0 0 0 / 0.06)`)
- **lg** (`box-shadow: 0 8px 24px rgb(0 0 0 / 0.12)`)

<!-- sovrium:narrative:begin section="elevation" -->

The system is flat at rest. Depth between a surface and the page is made by value, not by shadow: Sidebar Paper against Paper, Grey Wash for a resting fill, and a 1px ring at 10% of the foreground (`ring-1 ring-foreground/10`) around every card and dialog. Shadows are reserved for layers that float above the page for a moment and go away: sheets, popovers, dropdown menus, the command palette. An overlay is a 10% black scrim with a light backdrop blur.

### Named Rules

**The Flat-at-Rest Rule.** Nothing resting on the page casts a shadow. A shadow is the signal that a layer is temporary and above the page; when it closes, the shadow goes with it.

<!-- sovrium:narrative:end -->

## Shapes

Corners are set with Tailwind's `rounded-*` utilities, each reading the radius step of the same name.

- **none** (`0`)
- **sm** (`0.375rem`)
- **base** (`4px`)
- **md** (`0.5rem`)
- **lg** (`0.625rem`)
- **xl** (`0.875rem`)
- **2xl** (`1.125rem`)
- **3xl** (`1.375rem`)
- **4xl** (`1.625rem`)
- **full** (`9999px`)

<!-- sovrium:narrative:begin section="shapes" -->

### Named Rules

**The Radius Ladder Rule.** Every corner is `--radius` times 0.6, 0.8, 1, 1.4 or 1.8, or full. A corner typed in pixels that is not on the ladder is a defect, and an app that wants another curvature changes `--radius`, not a component.

<!-- sovrium:narrative:end -->

## Components

Pages are built from Sovrium components that render shadcn/ui's anatomy. The front matter draws the canonical ones: `button-primary`, `button-secondary`, `button-outline`, `button-destructive`, `input`, `card`, `badge`, `popover`. Each paints with the tokens it names, and states such as hover and focus come from the same tokens.

### Guidance

- **console-topbar**: Wrap every admin page with it, through the shell. When: When a page has a place in the navigation tree — which is all of them. Don't: Do not put page actions here; they belong to console-data-page-header.
- **console-data-page-header**: Put it above any grid, list or board that reads a collection. When: When the page is ONE collection; a page with two grids heads each one instead. Don't: Do not repeat the breadcrumb here — console-topbar already carries it.
- **console-empty-state-card**: Use it wherever a collection can legitimately be empty on a fresh install. When: When the emptiness is normal; a FAILED read is an error state, not this. Don't: Do not ship it without the next action — an empty state with no way forward is a dead end.
- **console-audit-row**: Use it for any reverse-chronological list of things that happened. When: When the row is an EVENT; a row that is a record belongs in a table. Don't: Do not make the timestamp relative — an operator correlating with a log needs the clock time.

<!-- sovrium:narrative:begin section="components" -->

Plain and unhurried. Large, exact, no bounce. A press moves a button one pixel down; focus is a 3px ring at 50% alpha on a Focus Ring border; nothing animates for longer than 200ms. Every component is shadcn's anatomy under shadcn's name, with Sovrium's recipes in `src/presentation/design/*-default-classes.ts` choosing the rung and the density.

**The Reduced-Motion Rule.** When the reader's system asks for reduced motion, nothing keeps moving on an idle page: the pulse of a skeleton, the spin of a loader, a bounce or a ping stand still, and the sidebar's scroll-driven edge fade is off. A short transition that answers an action, such as the sidebar folding, still plays.

### Signature Component: the two-line voice

Four moments where the system speaks (empty, long-running, error, success) each render as two lines in the same face: a chrome line at Ink and a guidance line one rung down at Grey Text. The separation is weight and colour, never a second typeface or a colour badge. It is a copy pattern as much as a visual one, and it is the one Sovrium-specific pattern in the console.

<!-- sovrium:narrative:end -->

## Do's and Don'ts

How this design changes: in the app's `design` key, in `design.components` for a component everywhere it appears, and in a component's `classes` or `className` for one place. Then regenerate this file with `sovrium design-system --format design-md --output DESIGN.md`.

### Do:

- **Do** change a colour, radius, spacing step or type rung in the app's `design` key, then regenerate this file.
- **Do** restyle a component everywhere through `design.components`.
- **Do** adjust one element through its `classes` or `className`, with the token utilities this file names.
- **Do** build pages from shadcn/ui components, by their shadcn names.
- **Do** refer to colours, radii and spacing by the token names in the front matter.

### Don't:

- **Don't** write a CSS, HTML or font file: the Sovrium binary renders every page and does not load one.
- **Don't** invent a new visual world: this app is shadcn/ui base-nova on Base UI.
- **Don't** paste a literal colour or size into a page: name its token.
- **Don't** edit this file outside its narrative blocks: the next export rewrites it.

<!-- sovrium:narrative:begin section="dos-and-donts" -->

### The console's own

Do:

- **Do** speak shadcn's names and anatomy for every component, block and part; a page described in shadcn terms is the design.
- **Do** change a default by moving the shadcn pin and re-pulling the snapshot (`bun run pull:shadcn-registry`), never by typing a value.
- **Do** keep every surface at rest in the zero-chroma ramp, and let chroma mean one of destructive, success, warning, info.
- **Do** edge a resting card or dialog with the 1px ring at 10% foreground, and reserve shadows for layers that float and close.
- **Do** write body and cell text as `text-sm` and secondary text as `text-xs`; the console reads the host's ladder, never a scale of its own.
- **Do** draw controls at shadcn's sizes (32 to 36px, 32px in a toolbar) with no target under 24px, keep one obvious action per page with the rest behind one "More", and keep corners on the radius ladder derived from `--radius`.
- **Do** carry an app's character only through its config's four keys: `design`, `design.components`, `classes`, `className`.
- **Do** inline Geist faces and commit static images as AVIF; the runtime transform emits WebP.

Don't:

- **Don't** add a Sovrium-branded default, token, palette or typeface to the binary (ADR-045 D12); the engine ships shadcn's design system and nothing on top.
- **Don't** introduce a second typeface or italic serif voice; the token layer is tested to contain none.
- **Don't** put a shadow on a resting card, table or panel, or tint the page to make depth.
- **Don't** paint a success confirmation green or give it a badge; success is a plain line. A status badge on data may use the success tint.
- **Don't** use gradients, glass, coloured KPI icons, emoji, confetti or marketing chrome inside the product; that is the confirmed anti-reference.
- **Don't** use a red fill at rest; destructive is text on a 10% tint until the action is confirmed.
- **Don't** hand-copy a token value into a recipe or island; reference the variable (`var(--primary)`, `text-base`) so a pin bump moves everything at once.

<!-- sovrium:narrative:end -->
