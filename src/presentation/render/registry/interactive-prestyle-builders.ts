/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Prestyled-by-default className builders for the `link` and `icon` schema
 * dispatchers. Lives in a sibling file rather than inlined into
 * `interactive-components.ts` because that file already brushes against the
 * 400-line `max-lines` cap; extracting these builders keeps the dispatcher
 * itself focused on the registry shape (one `case 'link': …` arrow per
 * component-type).
 *
 * Neither builder reads the component: the schema gives a link and an icon no
 * style vocabulary of their own, so each paints its recipe's defaults under the
 * author's className.
 */

import { type ButtonVariant } from '@/presentation/design/button-default-classes'
import { CARD_CONDITIONAL_BLOCK_PADDING } from '@/presentation/design/card-default-classes'
import { cn } from '@/presentation/design/class-merge'
import { floorGivingWayTo } from '@/presentation/design/component-floor'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { yieldOutlineToAuthor } from '@/presentation/render/styling/outline-yield'
import {
  computeIconClasses,
  computeLinkClasses,
} from '../../design/interactive-content-default-classes'

/**
 * Legacy `.btn-{variant}` className tokens → schema `ButtonVariant`. The legacy
 * component-layer rule (`.btn-destructive { background: var(--color-destructive) }`)
 * lives in `@layer components`, but the prestyled-by-default variant utility
 * (`bg-[var(--sv-…)]`) lands in `@layer utilities`, which wins the cascade in
 * Tailwind v4 (`theme, base, components, utilities`). So an author who styles a
 * button purely via `className: 'btn btn-destructive'` (no `variant` field)
 * would otherwise get the `default` prestyle (`--primary`) painted OVER the
 * legacy destructive rule. Deriving the variant from the className token keeps
 * the prestyled channel and the legacy class in agreement. `btn-primary` maps
 * to `default` (primary IS the default tone in this system).
 */
const BTN_CLASS_TO_VARIANT: Record<string, ButtonVariant> = {
  'btn-primary': 'default',
  'btn-destructive': 'destructive',
  'btn-outline': 'outline',
  'btn-secondary': 'secondary',
  'btn-ghost': 'ghost',
  'btn-link': 'link',
  'btn-fab': 'fab',
}

/**
 * Derive a button variant from a legacy `.btn-{variant}` token in the
 * author-supplied className. Returns `undefined` when no token matches so the
 * caller falls through to the schema `variant` field (or the `default` tone).
 */
export const variantFromButtonClassName = (
  authorClassName: string | undefined
): ButtonVariant | undefined => {
  if (!authorClassName) return undefined
  return authorClassName
    .split(/\s+/)
    .map((token) => BTN_CLASS_TO_VARIANT[token])
    .find((variant) => variant !== undefined)
}

/**
 * Merge the recipe defaults with the author's `className` so the author wins
 * any same-property conflict. Shared across the component-registry renderers
 * (media / display / structural / interactive) — the single canonical
 * prestyle-merge.
 *
 * It does not concatenate (`${defaults} ${authorClassName}`) and rely on "the
 * author is later, so it wins at the Tailwind cascade". That is false: Tailwind
 * v4 emits utilities in ITS own order, not in the order a function concatenated
 * them, so `p-4 p-8` resolves to whichever `p-*` rule the stylesheet happens to
 * emit last. `resolveClasses` runs the list through
 * tailwind-merge instead, which DROPS the loser — so the winner is decided here.
 *
 * `authorClassName` arrives already carrying the `design.components` layer and
 * the accessibility floor: `buildFinalClassName` folded them into
 * `elementProps.className` at the correct precedence
 * (`design.components` < author < floor) before any renderer saw it. So this
 * function stays two-layer and every recipe site gets the new key for free.
 *
 * `replaceDefaults` is the one thing a `className` cannot carry, because the
 * recipe is computed INSIDE the renderer: `design.components[<type>].replace`
 * drops it. The floor is unaffected — it is already inside `authorClassName` —
 * which is exactly why the floor is a separate layer rather than part of the
 * recipe an operator is allowed to replace.
 *
 * An outline the merged list draws then outlives the recipe's outline removal
 * (`yieldOutlineToAuthor`), so an author's keyboard outline on a link or a
 * button draws.
 */
export const mergePrestyle = (
  defaults: string,
  authorClassName: string | undefined,
  replaceDefaults = false
): string =>
  yieldOutlineToAuthor(resolveClasses(replaceDefaults ? '' : defaults, undefined, authorClassName))

/**
 * {@link mergePrestyle} for a card surface (a card, a KPI tile): the recipe's
 * conditional block padding (zero under a footer, zero over a leading image)
 * is first dropped on each side `authorClassName` pads itself. That padding
 * carries a variant prefix `tailwind-merge` does not match against a plain
 * `p-6`, and its `:has()` selector would otherwise outweigh it.
 */
export const mergeCardSurface = (recipe: string, authorClassName: string | undefined): string => {
  const authored = authorClassName ?? ''
  const dropped = new Set(
    CARD_CONDITIONAL_BLOCK_PADDING.filter(
      ({ side }) =>
        authored.trim() !== '' && !cn(`${side}-0`, authored).split(' ').includes(`${side}-0`)
    ).flatMap(({ tokens }) => tokens)
  )
  const yielded = recipe
    .split(' ')
    .filter((token) => !dropped.has(token))
    .join(' ')
  return mergePrestyle(yielded, authorClassName)
}

/**
 * Build the merged className for a `link` component: the link recipe under the
 * author's className.
 *
 * With the accessibility floor armed (`floorArmed`), the recipe's focus block
 * gives way on the same terms as the floor it replays: the floor already left
 * `authorClassName` where a layer set its focus underline, and the recipe sits
 * below every layer, so its own outline removal would otherwise
 * survive and hide the browser's focus outline.
 */
export const buildLinkClassName = (
  authorClassName: string | undefined,
  replaceDefaults = false,
  floorArmed = false
): string => {
  const recipe = computeLinkClasses()
  return mergePrestyle(
    floorArmed ? floorGivingWayTo(recipe, authorClassName) : recipe,
    authorClassName,
    replaceDefaults
  )
}

/**
 * Build the merged className for an `icon` component: the icon recipe under
 * the author's className.
 *
 * A pixel `props.size` (passed as `pixelSize`) drops the size class, so the
 * author's size is the one drawn.
 */
export const buildIconClassName = (
  authorClassName: string | undefined,
  pixelSize?: unknown
): string =>
  // A pixel `props.size` is drawn at that size: a size class would beat the
  // SVG's own width/height attributes at the cascade.
  mergePrestyle(computeIconClasses({ sized: pixelSize === undefined }), authorClassName)
