/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ElementPropsConfig } from './props-builder-config'

/**
 * The engine types whose RENDERER gives the root a display of its own, and which
 * must therefore never receive the contentless placeholder's inline one.
 *
 * This is ONE of the two places a display can already be declared. The other is
 * the AUTHOR's own className, read by {@link classNameDeclaresDisplay}. The rule
 * both serve is the same and is stated once on `buildEmptyElementStyles`: never
 * OVERRULE a display somebody else declared. They cannot be collapsed into one
 * check — see the next paragraph for why a renderer's recipe is invisible here.
 *
 * ─── WHY A LIST, AND WHY THIS LIST ──────────────────────────────────────────
 *
 * A renderer applies its root recipe AFTER `buildElementProps` has run —
 * `mergePrestyle(computeKbdChordClasses(), authorClassName)` in
 * `render/registry/kbd-component.tsx`, and the same shape in `avatar`,
 * `preview` and `swatch`. So `config.finalClassName` cannot be inspected for a
 * display here: at this point in the pipeline the recipe does not exist yet,
 * and reading the className would report "no display" for every one of them.
 *
 * Nor can the placeholder be moved into the className to let tailwind-merge
 * settle it. Those renderers merge the recipe as the DEFAULTS and the incoming
 * className as the AUTHOR layer, and the author layer wins — so a placeholder
 * `inline-block` travelling in `finalClassName` would beat the very recipe it
 * must lose to. The precedence runs the wrong way for that trick.
 *
 * What is left is a carve-out by type, which is exactly what `image` already
 * is: the same rule, stated for four further types. Each draws its own box, and a box whose
 * inline display is overruled is not a flex container, so it has no gap and nothing to
 * align.
 *
 * `badge` is on the list for the same reason. A status badge carries no textual content of
 * its own — its dot and its label are rendered CHILDREN — so it reaches this branch
 * whenever it is nested, which is everywhere a status chip actually lives: in a row, a cell
 * or a card. All three badge variants declare their own display, so none of them needs the
 * placeholder's: `status` and the default pill are `inline-flex`, and `contrast` renders a
 * span of text that is inline either way.
 *
 * ─── AND WHY IT IS NOT SIMPLY DROPPED FOR EVERY TYPE ────────────────────────
 *
 * `min-width` and `min-height` DO NOT APPLY to a non-replaced inline box (CSS 2.1 §10.4),
 * so the 1x1 minimum this function exists to guarantee rides on that `display`. An empty
 * `text` child renders `<span data-component-type="text"></span>` with no recipe and no
 * display of its own; without `inline-block` it collapses to a zero box and Playwright
 * reports it `hidden`. `APP-COMPONENTS-CHILDREN-LANG-REGRESSION`, which asserts four
 * positional children are visible, holds it.
 *
 * So almost every type NEEDS the inline display, and only the handful that draw their own
 * are harmed by it.
 *
 * ─── THE COST, STATED ───────────────────────────────────────────────────────
 *
 * The next component found in the same trap has to be added here by hand, and nothing will
 * say so — the symptom is a `gap` or an `items-center` that computes and paints nothing. It
 * is paid for by a list that is greppable and pinned in `props-builder.test.ts`.
 */
const SELF_DISPLAYING_TYPES: ReadonlySet<string> = new Set([
  'kbd',
  'avatar',
  'preview',
  'swatch',
  'badge',
  // `form`: a form's body comes from its `fields`, never from `children` or
  // `content`, so `hasContent` — `Boolean(content || children?.length)` — is
  // false for EVERY form. An inline `display:inline-block` would beat its own
  // `flex flex-col gap-3.5`, and the gap between its fields would paint
  // nothing.
  //
  // It needs no placeholder minimum in exchange: a form ALWAYS renders its
  // fields and its submit, so it has intrinsic content in every case the 1x1
  // floor exists to protect. That is exactly the `image` argument.
  'form',
  // `table`, for the same reason: written rows come from `tableRows` and bound
  // rows from `dataSource`, never from `children`, so every table read as
  // contentless. A static table carried `display:inline-block` and shrank to
  // its columns inside its full-width `table-container`.
  'table',
  // `separator` never has content: a labelled one is a flex row of rule, label,
  // rule, and an inline-block would shrink it to its label in a block parent.
  'separator',
  // `item` lays its slots out as a flex row of its own.
  'item',
  // `button`, when it is icon-only: an `icon` and no text is contentless here,
  // and the inline `inline-block` beat the recipe's `inline-flex items-center
  // justify-center`, so the icon sat against the box's left edge on every app.
  'button',
])

/**
 * Every Tailwind utility that sets `display`, as the bare utility with no
 * variants. Transcribed from the framework's Display page rather than derived,
 * because a utility this list misses simply keeps the placeholder's display.
 */
const DISPLAY_UTILITIES: ReadonlySet<string> = new Set([
  'block',
  'inline-block',
  'inline',
  'flex',
  'inline-flex',
  'table',
  'inline-table',
  'table-caption',
  'table-cell',
  'table-column',
  'table-column-group',
  'table-footer-group',
  'table-header-group',
  'table-row-group',
  'table-row',
  'flow-root',
  'grid',
  'inline-grid',
  'contents',
  'item',
  'hidden',
])

/**
 * Strip a Tailwind class of its variants and its `!` important marker, leaving
 * the utility itself: `empty:hidden!` -> `hidden`, `md:dark:flex` -> `flex`,
 * `[&:not(:first-child)]:block` -> `block`.
 *
 * The split is on the LAST colon, which is what makes an arbitrary variant work:
 * its own colons are inside the brackets that precede the separator.
 */
function bareUtility(token: string): string {
  const withoutImportant = token.replace(/^!/, '').replace(/!$/, '')
  return withoutImportant.slice(withoutImportant.lastIndexOf(':') + 1)
}

/**
 * Has the AUTHOR declared a display for this element in its own className?
 *
 * The second source of an already-declared display, beside
 * {@link SELF_DISPLAYING_TYPES}. Unlike a renderer's root recipe, an author's
 * className IS visible at this point in the pipeline, so this half needs no
 * hand-maintained list of types and cannot silently fall behind one.
 *
 * ─── THE CASE IT SERVES ─────────────────────────────────────────────────────
 *
 * A `text` element that carries no authored `content` because it is FILLED AT
 * RUNTIME — an action's `onSuccess.status` target — is contentless by this
 * builder's test, which only knows about `content` and `children`. Authors write
 * `empty:hidden` on exactly those elements, so the box does not sit in the
 * layout until it has something to say. The placeholder's inline
 * `display:inline-block` would beat that class, so the box would stay, and an
 * assertion waiting for the element to become visible would be satisfied at once
 * by an EMPTY span.
 *
 * ─── WHY EVERY DISPLAY UTILITY AND NOT ONLY THE HIDING ONES ─────────────────
 *
 * Because the rule is "never overrule a declared display", and `flex` is as much
 * a declaration as `hidden`. Overruling a `flex` is not a harmless difference:
 * it is what the {@link SELF_DISPLAYING_TYPES} list exists for, since an inert
 * `gap` paints 0px between a badge's dot and its label. It is also the confined
 * half: every display other than `hidden`, `inline` and `contents` still
 * generates a block-level box, so the 1x1 minimum this function guarantees keeps
 * applying (CSS 2.1 §10.4 — min-* do not apply to a non-replaced INLINE box,
 * which is the whole reason the placeholder declares a display at all). An
 * element with no display utility at all is untouched, and that is the
 * population the twenty-one @regression specs pin.
 */
function classNameDeclaresDisplay(className: string | undefined): boolean {
  if (!className) return false
  return className.split(/\s+/).some((token) => DISPLAY_UTILITIES.has(bareUtility(token)))
}

/**
 * Has a display already been declared for this element, by either of the two
 * sources that can declare one? See {@link SELF_DISPLAYING_TYPES} for the type
 * half and {@link classNameDeclaresDisplay} for the author half.
 */
function displayAlreadyDeclared(config: ElementPropsConfig): boolean {
  return SELF_DISPLAYING_TYPES.has(config.type) || classNameDeclaresDisplay(config.finalClassName)
}

/** The types that are never empty: an `image` draws its bitmap, a `button` its label or icon. */
const DRAWS_ITS_OWN_CONTENT: ReadonlySet<string> = new Set(['image', 'button'])

/**
 * Build styles for empty elements (components and grids without content)
 */
export function buildEmptyElementStyles(config: ElementPropsConfig): Record<string, unknown> {
  if (config.hasContent) return {}

  // An `image` element is never truly "empty" — it renders its own intrinsic
  // content (the bitmap from `src`) and is sized by `h-*`/`w-*` classes, so it
  // takes no placeholder minimum either and keeps only its shadow.
  //
  // No type takes an inline `display`: an INLINE `style="display:…"` beats
  // every class-based display utility, so it would defeat `hidden` /
  // `dark:hidden` / `dark:block` here — the dual-image dark/light logo lockup
  // would show BOTH images at once. See the note below.
  //
  // A `button` is never empty either: it draws its label or its icon, and its
  // recipe gives it a height. An inline 1px minimum on it would be invisible
  // but unbeatable: a `design.components.button` entry setting `min-h-*` would
  // lose on every button placed inside a container and win on every other one.
  if (DRAWS_ITS_OWN_CONTENT.has(config.type)) {
    return config.styleWithShadow && Object.keys(config.styleWithShadow).length > 0
      ? { style: { ...config.styleWithShadow } }
      : {}
  }

  // A component reference or a positional child with no content of its own: a
  // 1x1 minimum, so an empty box is still findable on the page, and the display
  // that minimum needs to mean anything — unless a display is already declared.
  //
  // THE RULE IS NOT "NEVER DECLARE A DISPLAY", IT IS "NEVER OVERRULE ONE", and
  // there are exactly two ways one can already have been declared:
  //
  //   the TYPE's renderer   — {@link SELF_DISPLAYING_TYPES}, a list, because the
  //                           root recipe is merged AFTER this runs and so
  //                           cannot be read off the className here
  //   the AUTHOR's class    — {@link classNameDeclaresDisplay}, read directly,
  //                           because `finalClassName` IS the author layer
  //
  // The 1x1 minimum is stamped either way. It costs nothing on a box that is
  // `display:none` and it is the floor that keeps an unstyled empty child
  // findable, so only the `display` key is withheld.
  if (config.componentName || config.childIndex !== undefined) {
    return {
      style: {
        ...config.styleWithShadow,
        ...(displayAlreadyDeclared(config) ? {} : { display: 'inline-block' }),
        minHeight: '1px',
        minWidth: '1px',
      },
    }
  }

  // Grid without content and not a component reference
  if (!config.componentName && config.type === 'grid') {
    return {
      style: {
        ...config.styleWithShadow,
        minHeight: '100px',
        minWidth: '100px',
      },
    }
  }

  return {}
}
