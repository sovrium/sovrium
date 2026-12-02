/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateClickAnimationCSS } from '@/infrastructure/css/styles/click-animations'
import { generateEntranceAnimationCSS } from '@/infrastructure/css/styles/entrance-animations'
import { REDUCED_MOTION_LOOPS } from '@/infrastructure/css/styles/reduced-motion-loops'
import { buildSelectRules } from '@/infrastructure/css/styles/select-rules'

/**
 * Component-layer class builders.
 *
 * The always-present default token layer (`default-theme-layer.ts`, injected by
 * `compiler.ts`) guarantees every canonical role token (`bg`, `fg`, `primary`,
 * `border`, `error-*`, …) is defined — with light/dark values, and recolored by
 * author `design.colors` via the alias bridge. So these builders emit canonical
 * token classes UNCONDITIONALLY; the old literal-color fallback branches
 * (`bg-blue-600`, `border-gray-200`, …) are dead and have been removed.
 *
 * ## Why this layer is nearly empty
 *
 * It carries no rule per component name — no `.card`, `.badge`, `.btn` and its
 * variants, `.toast`, `.nav`, `.sidebar`, `.modal-*`, `.alert-*` or
 * `.data-table th`. Such a rule is useless for one of two reasons:
 *
 *  - **Nothing wears the class.** `.toast`, `.nav`, `.sidebar`, `.modal-*`,
 *    `.alert-*`, `.data-table th` and `.container-page` have no emitter at all.
 *    The real toast is `[data-toast]`, the real nav and alerts are their own
 *    recipes. A rule for those names only matches fixtures that invent them.
 *  - **A recipe already paints it.** `.card`, `.badge` and the `.btn-*` family
 *    as `@apply` rules would sit in `@layer components`, while the recipes
 *    covering the same elements land in `@layer utilities`, which WINS in
 *    Tailwind v4. Such rules are painted over and drift into being wrong
 *    unnoticed (a `.card` shadow where a card casts none; a pill `.badge` where
 *    a badge is barely rounded) — invisible precisely because they never reach
 *    the screen.
 *
 * The CLASSES in that second group are still emitted onto the DOM and must stay
 * there: `style-processor.ts` writes them from `COMPONENT_TYPE_CLASS_MAP`, and
 * `variantFromButtonClassName` reads the `btn-*` token back to recover a
 * button's variant. Retiring a RULE is cascade-safe; removing the class is not.
 *
 * What survives here is only what nothing else provides: the bare-element
 * `input, select, textarea` chrome, the standalone form shell, and `.btn-icon`
 * — the one rule with a geometric effect (36×36 where the same button would be
 * 42×36) that no recipe duplicates.
 */

/**
 * Build input element classes — the Notion / Airtable-grade DEFAULT for every
 * `<input>` / `<select>` / `<textarea>` across every Sovrium business app AND
 * the admin console. Emitted ONCE under `@layer components` (see
 * {@link generateElementRules}), so any form gets polished controls with zero
 * per-app config — the dogfood win — while staying 100% overridable (author
 * `className` and `app.design.*` tokens still win at the cascade).
 *
 * Beyond the bare surface/border/focus tokens, this paints the chrome bare
 * inputs were missing: a calm rounded shape (`rounded-md`), comfortable
 * padding + a consistent control height (`px-3 py-2 text-sm leading-tight`),
 * full-width so controls fill their field column, a quiet muted placeholder, a
 * smooth focus transition, shadcn's one-ring focus with a ring-coloured edge, and a
 * legible disabled state. Color goes through canonical role tokens only —
 * never raw colors — so design overrides win. The resting edge is the `input`
 * token, as the `input` component draws it, never the hairline `border`.
 *
 * A `<select>` needs more than this shared surface to look like the input
 * beside it — native drawing off, a chevron, a wider right inset and a muted
 * placeholder — and gets it from `buildSelectRules` (`select-rules.ts`), which
 * lives in the utilities layer for the reason documented there.
 *
 * @returns CSS class string for input/select/textarea base styles
 */
export function buildInputClasses(): string {
  return [
    'block',
    'w-full',
    'rounded-md',
    'border',
    'border-input',
    'bg-background',
    'px-3',
    'py-2',
    'text-sm',
    'leading-tight',
    'text-foreground',
    'placeholder:text-foreground-subtle',
    'transition-colors',
    // shadcn/ui's control focus: the edge takes the ring colour and ONE 3px
    // ring at half its strength draws around it — no ring offset. An offset
    // draws a gap in the page colour and a second ring outside it, and this
    // rule reaches recipe-styled controls too (the recipe paints over it in
    // the utilities layer but cannot remove an offset it never names), so an
    // offset here was a second ring around every focused input.
    'focus:border-ring',
    'focus:ring-3',
    'focus:ring-ring/50',
    'focus:outline-none',
    'disabled:cursor-not-allowed',
    'disabled:opacity-60',
  ].join(' ')
}

/**
 * The one surviving `.btn-*` rule.
 *
 * Its siblings (`.btn`, `.btn-primary`, the variant and size modifiers) were
 * all overpainted by the button recipe in `@layer utilities` and have been
 * retired. This one is different because it changes GEOMETRY rather than
 * colour: an icon button is 36×36 where the same button would be 42×36, and no
 * recipe reproduces that. The square is pinned by
 * `component-schema-enhancements.spec.ts` and `config/config-contract.spec.ts`.
 *
 * @returns the `@layer components` rule fragment for the icon button
 */
function buildIconButtonRule(): string {
  return `
      .btn-icon { @apply p-0 h-9 w-9; }`
}

/**
 * Build the default chrome for STANDALONE form pages (`form-renderer.tsx`):
 * the `.form-page` shell, the `.form-title` / `.form-description` header, and
 * the submit button. These class names were previously decorative (no backing
 * rule), so a standalone form rendered as edge-to-edge bare controls. Emitting
 * real rules here gives every `app.forms[]` form an Airtable/Notion-grade
 * default — a centered card with comfortable padding, a clear title hierarchy,
 * and a real primary submit button — with zero per-form config, while staying
 * fully overridable (author `display.theme` tokens + role tokens win).
 *
 * @returns the `@layer components` rule fragment for the form shell
 */
function buildFormShellRules(): string {
  return `
      /* On a phone the shell and the card give up side padding to the
         questions: a 0 to 10 scale needs its eleven 24 pixel targets on one
         row of a 320 pixel screen. */
      .form-page {
        @apply mx-auto flex w-full max-w-2xl flex-col gap-6 px-3 py-10 sm:px-6 md:py-16;
      }
      .form-page > form {
        @apply rounded-lg border border-border bg-card p-3 shadow-sm sm:p-8;
      }
      /* The standalone form's title is that page's h1, so it takes the h1 rung
         (30px) — and the description under it takes the lead rung (18px), the
         same pair \`computeHeadingClasses\` and \`computeBodyClasses\` produce for
         a title and its deck anywhere else.

         Both moved when the platform ladder did. The pass that held rendered
         sizes steady across the repo skipped this file, so \`text-3xl\` kept its
         name and quietly became 24px; \`APP-THEME-COMP-008\` is the spec that
         caught it. Neither carries a \`leading-*\` class any more, for the reason
         the prose recipes do not: a rung emits its own line-height, and a
         leading class WINS the merge and replaces it.

         The display size is scoped to \`.form-page\`: only there is the title
         the page's h1. An embedded form's title is a section of its host page
         (\`props.headingLevel\` demotes it to h2/h3), so it keeps the size of
         the heading level it renders as instead of outsizing the page's own
         h1. */
      .form-title {
        @apply text-foreground font-semibold tracking-tight;
      }
      .form-page .form-title {
        @apply text-4xl;
      }
      .form-description {
        @apply text-muted-foreground max-w-prose text-xl;
      }
      /* The negative top margin tightens the title→description pair against the
         standalone shell's \`gap-6\` flex rhythm. It is scoped to \`.form-page\`
         so it applies ONLY on the standalone form page — an embedded/dialog form
         body (rendered WITHOUT the \`.form-page\` shell) keeps normal, non-cramped
         title→description spacing instead of pulling the description up under the
         title. */
      .form-page .form-description {
        @apply -mt-3;
      }
      .form-group-label {
        @apply text-foreground border-border border-b pb-2 text-base font-semibold;
      }`
}

/**
 * The controls of a form field (`.form-field`, the wrapper every `app.forms[]`
 * field renders in) that hold ONE line of text: every `<input>` but the ones
 * that draw a mark, a slider, a swatch or a button, and a dropdown `<select>`.
 *
 * They take the `input` component's height (`h-8`, 32px — shadcn/ui's
 * base-nova `Input`), so a form's controls and an input written as a
 * component beside it are one size. A `<textarea>` and a list-box select grow
 * with their content and keep no fixed height. Scoped to the form field rather
 * than every bare element: the compact controls islands draw (a pager's page
 * box, a grid cell editor) carry their own padding and no height, and must not
 * grow to 32px.
 */
const SINGLE_LINE_CONTROL_SELECTOR = [
  '.form-field input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="hidden"]):not([type="image"]):not([type="submit"]):not([type="button"]):not([type="reset"])',
  '.form-field select:not([multiple]):not([size])',
].join(', ')

/**
 * The controls the bare-element box paints: every text-like `<input>`, every
 * `<select>` and `<textarea>`. A checkbox or a radio is left out — it draws a
 * mark at its own size, and the box's `block w-full` would stretch it into a
 * bar the width of its form beside its label.
 */
export const BARE_CONTROL_SELECTOR =
  'input:not([type="checkbox"]):not([type="radio"]), select, textarea'

/**
 * The bare-ELEMENT rule. Unlike a component class rule,
 * this one has no recipe to be overpainted by: it is what a plain `<input>`
 * looks like when nobody styled it, which is exactly the case a component
 * recipe never reaches.
 */
function generateElementRules(): string {
  return `
      ${BARE_CONTROL_SELECTOR} { @apply ${buildInputClasses()}; }
      ${SINGLE_LINE_CONTROL_SELECTOR} { @apply h-8; }
${buildFormShellRules()}`
}

/**
 * Generate the `@layer components` block.
 *
 * Deliberately small — see the module header for why there are no component
 * class rules. It takes no `design`: every rule here is design-independent.
 *
 * @returns CSS @layer components rule as string
 */
export function generateComponentsLayer(): string {
  return `${SCROLL_FADE_KEYFRAMES}
@layer components {${buildIconButtonRule()}
${generateElementRules()}
    }`
}

/**
 * The edge fade of a scroll region with more below, as keyframes a region runs
 * on its OWN scroll timeline (`animation-timeline: scroll(self)`, set by the
 * recipe that wants it — the sidebar's navigation root).
 *
 * Driving the mask from the scroll position is what makes it conditional
 * without a line of script: a region whose content fits has an INACTIVE
 * timeline, so the animation applies nothing and the region draws no fade; a
 * region that overflows draws it from the top, and drops it on reaching the
 * bottom, where nothing lies beyond. The value is discrete, so it holds until
 * the last percent of the scroll.
 *
 * Named `sv-` because keyframe names are global, not layered.
 */
export const SCROLL_FADE_KEYFRAMES = `@keyframes sv-scroll-fade-end {
      0%, 98% { mask-image: linear-gradient(to bottom, #000 calc(100% - 3rem), transparent); }
      100% { mask-image: none; }
    }`

/**
 * Generate utilities layer styles
 * Combines static utilities with click interaction animations
 *
 * @returns CSS @layer utilities rule as string
 *
 * @example
 * generateUtilitiesLayer()
 * // => '@layer utilities { .shadow-none:not(:focus-visible) { ... } ... }'
 */
export function generateUtilitiesLayer(): string {
  // Entrance before click: both set `animation`, and a click's feedback has to
  // win over the entrance an element carries for the rest of its life.
  const entranceAnimations = generateEntranceAnimationCSS()
  const clickAnimations = generateClickAnimationCSS()

  // No plain utility (`.text-center`, `.text-balance`) is restated here: this
  // block lands after Tailwind's own utilities, so a restated one would win over
  // every responsive variant of its property (`sm:text-left`, `md:text-pretty`)
  // on every element carrying both. Tailwind emits both from the candidates.
  return `@layer utilities {
      /* Override Tailwind v4's multi-layer shadow system for shadow-none — but
         never on a control that has keyboard focus: its focus ring is drawn
         with box-shadow too, and a flat control must still show where focus
         is (WCAG 2.4.7). On focus, Tailwind's own shadow-none applies, which
         zeroes the shadow layer and keeps the ring layer. */
      .shadow-none:not(:focus-visible) {
        box-shadow: none !important;
      }

      /* A chart (recharts) puts its surface and its pie layer in the tab order;
         shadcn's chart anatomy hides their outline, so they would take focus
         invisibly. A focused part draws the ring colour as an outline. */
      .recharts-surface.recharts-surface:focus-visible,
      .recharts-layer.recharts-layer:focus-visible,
      .recharts-sector.recharts-sector:focus-visible {
        outline: 2px solid var(--ring);
        outline-offset: 2px;
      }
${buildSelectRules()}

      ${entranceAnimations}
      ${clickAnimations}${REDUCED_MOTION_LOOPS}
    }`
}
