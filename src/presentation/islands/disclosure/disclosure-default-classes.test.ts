/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeAccordionIconClasses,
  computeAccordionPanelClasses,
  computeAccordionRootClasses,
  computeAccordionTriggerClasses,
} from './disclosure-default-classes'
import {
  computeTabClasses,
  computeTabDescriptionClasses,
  computeTabIndicatorClasses,
  computeTabLabelClasses,
  computeTabPanelClasses,
  computeTabsListClasses,
  computeTabsRootClasses,
} from './tabs-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('disclosure-default-classes', () => {
  test('tabs list horizontal uses border-b separator with standard border tone', () => {
    const out = computeTabsListClasses()
    expect(out).toContain('flex')
    expect(out).toContain('border-b')
    expect(out).toContain('border-border')
    expect(out).not.toContain('flex-col')
  })

  // ── Contracts for the rich-tabs capability ───────────────────────────────
  //
  // Two contracts take an orientation:
  //   - `computeTabsRootClasses({ orientation })` — `''` for horizontal, a
  //     stacked-then-side-by-side two-track GRID for vertical. Also driven by
  //     APP-PAGES-TABS-016/017.
  //   - `computeTabPanelClasses({ orientation })` — the vertical panel needs
  //     `min-w-0` so a wide code block scrolls inside the panel instead of
  //     shoving the trigger column off-screen.
  //
  // The vertical split is declared ONCE, on the root, as a grid track — not as
  // a width on the list plus a `flex-1` on the panel. Three tests below pin
  // that: the root HAS the track, and the list and panel do NOT re-declare it.
  // The same string is emitted pre-hydration by the SSR placeholder in
  // `island-form-components.tsx` (which cannot import this file across the
  // presentation-render → presentation-island boundary), so a divergence
  // here is a visible repaint when the island mounts (APP-PAGES-TABS-018).

  test('tabs list is a positioning context in BOTH orientations', () => {
    // The `<Tabs.Indicator>` is `absolute`, and Base UI measures its geometry
    // against the list's `offsetParent`. Without `relative` on the list the
    // indicator resolves against whatever ancestor happens to be positioned,
    // and paints nowhere at all.
    expect(computeTabsListClasses()).toContain('relative')
    expect(computeTabsListClasses({ orientation: 'vertical' })).toContain('relative')
  })

  test('tabs list vertical is a column whose separator follows the responsive layout', () => {
    const out = computeTabsListClasses({ orientation: 'vertical' })
    expect(out).toContain('flex-col')
    expect(out).toContain('border-border')
    // Below `md` a vertical tab set stacks ABOVE its panel (a two-line trigger
    // cannot read in a narrow side column), so the separator has to be the
    // bottom edge there and the right edge only once the column moves beside
    // the panel. A bare `border-r` paints a hairline down the side of a
    // full-width block, dangling against nothing.
    expect(out).toContain('border-b')
    expect(out).toContain('md:border-b-0')
    expect(out).toContain('md:border-r')
    // The rail carries NO width of its own: it is the first grid track on the
    // root (see the tabs-root test above). A `md:w-72` here as well would be a
    // SECOND place the split is declared — an author who re-proportioned the
    // track would get a rail that ignored them, and the rail's edge would move
    // between the pre-hydration wrapper and the hydrated root.
    expect(out).not.toContain('md:w-72')
    expect(out).not.toContain('shrink-0')
  })

  test('tab active accent keys on data-[active], the attribute Base UI actually emits', () => {
    const out = computeTabClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('hover:text-foreground')
    expect(out).toContain('data-[disabled]:cursor-not-allowed')

    // Base UI exposes a tab's active state as `data-active`
    // (`TabsTabDataAttributes.active`), and has no `data-selected` attribute:
    // an active-state class keyed on that name matches nothing.
    expect(out).not.toContain('data-[selected]')
    const activeClasses = out.split(/\s+/).filter((cls) => cls.startsWith('data-[active]:'))
    expect(activeClasses.length).toBeGreaterThan(0)

    // AND the active classes are canonical role utilities, NOT var-fallback
    // arbitrary values. `arbitrary-var-safelist.ts` cannot match a bracketed
    // variant, so a class like `data-[active]:text-[var(--primary,…)]` is
    // silently dropped from the compiled stylesheet — it would look correct in
    // source and still paint nothing.
    expect(activeClasses.some((cls) => cls.includes('var(--'))).toBe(false)
  })

  test('tab carries a focus-visible ring so the strip is usable without a mouse', () => {
    // A tab list is roving-tabindex: exactly one trigger is tabbable and the
    // arrow keys move between them. With no focus ring, a keyboard reader
    // cannot see where they are — the strip is unusable without a pointer.
    expect(computeTabClasses()).toContain('focus-visible:')
  })

  test('tabs root puts a vertical set on a two-track grid from md up, and is inert horizontally', () => {
    // Horizontal returns the EMPTY string, not a layout: the strip already sits
    // above the panel in normal block flow, and `cn()` drops empty fragments,
    // so every existing consumer keeps byte-identical markup.
    expect(computeTabsRootClasses()).toBe('')

    const vertical = computeTabsRootClasses({ orientation: 'vertical' })
    expect(vertical).toContain('grid')
    // One track below `md`, two from `md` up — a two-line trigger cannot read
    // in a narrow side column.
    expect(vertical).toContain('grid-cols-1')
    // The rail's width is a TRACK on the root, not a width on the list. Both
    // shapes lay out the same 18rem rail, but only the track is a single class
    // an author can override: `cn()` resolves an author's own
    // `md:grid-cols-[…]` against this one as a normal tailwind-merge conflict,
    // and one class re-proportions the whole set. With the width on the list
    // instead, re-proportioning would mean overriding two classes on two
    // elements an author cannot reach.
    expect(vertical).toMatch(/(?:^|\s)md:grid-cols-\[/)
    // `items-start` so the trigger rail keeps its own height instead of
    // stretching to match a tall panel.
    expect(vertical).toContain('md:items-start')
  })

  test('tab trigger keeps its caption and description on separate lines', () => {
    // `block` is the whole point: without it the description runs on into the
    // caption's line and the pair reads as one long run-on caption.
    expect(computeTabLabelClasses()).toContain('block')

    const description = computeTabDescriptionClasses()
    expect(description).toContain('block')
    // Muted, so the caption still reads as the tab's NAME at a glance. The
    // tone is set explicitly rather than inherited so it survives the active
    // trigger's primary flip.
    expect(description).toContain('text-muted-foreground')
  })

  test('tab indicator is the primary-tone sliding bar with motion preserved', () => {
    const out = computeTabIndicatorClasses()
    // The active-tab underline uses the addressable `.bg-primary` role class
    // (resolving `--color-primary`, recolored by the author
    // `theme.colors.primary` bridge) rather than a `var(--primary, …)` var-fallback
    // arbitrary value, so a tenant primary override flows through and the
    // element stays findable via the `[class*="bg-primary"]` spec locator.
    expect(out).toContain('bg-primary')
    expect(out).toContain('absolute bottom-0')
    expect(out).toContain('transition-all')
    // Motion is declared; how long it runs is a design decision, not a
    // contract. What matters is that a duration EXISTS, so the bar slides
    // rather than teleporting between tabs.
    expect(out).toMatch(/(?:^|\s)duration-/)
  })

  test('tab panel uses strong foreground tone + matching px to the trigger strip', () => {
    const out = computeTabPanelClasses()
    expect(out).toContain('text-foreground')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
    // Horizontal keeps no track sizing at all — it is a block below the strip,
    // sized by normal flow. `min-w-0` is the class that separates the two
    // orientations since neither carries `flex-1`: asserting the absence of
    // `flex-1` here would be an assertion that cannot fail.
    expect(out).not.toContain('min-w-0')
  })

  test('tab panel fills the second grid track beside a vertical trigger rail, and may shrink inside it', () => {
    const out = computeTabPanelClasses({ orientation: 'vertical' })
    // No `flex-1`: the panel's width IS the second track (`minmax(0,1fr)`) on
    // the root, so it needs no sizing of its own. Keeping one would re-declare
    // the split on the item the track already sizes.
    expect(out).not.toContain('flex-1')
    // `min-w-0` is load-bearing. A GRID item defaults to `min-width: auto`
    // exactly as a flex item does, so without it one wide code block inside
    // refuses to shrink, blows the panel past its track, and shoves the trigger
    // rail off-screen instead of scrolling within the panel.
    expect(out).toContain('min-w-0')
  })

  // `radius-md`, not `radius-lg`: 6px is the shared surface radius the list,
  // table, gallery, chart and kpi shells all spend, and the accordion's too.
  // Pinned so the accordion cannot drift out of step with its sibling shells.
  test('accordion root composes radius-md shell + bordered surface + dividers', () => {
    const out = computeAccordionRootClasses()
    expect(out).toContain('border')
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    expect(out).toContain('divide-y')
    expect(out).toContain('divide-border')
  })

  test('accordion trigger lights up bg-subtle on hover AND when its panel is open', () => {
    const out = computeAccordionTriggerClasses()
    expect(out).toContain('text-foreground')
    expect(out).toContain('hover:bg-muted')
    expect(out).toContain('data-[open]:bg-muted')
    expect(out).toContain('data-[disabled]:cursor-not-allowed')
    expect(out).toContain('flex w-full items-center justify-between')
    expect(out).toContain('transition-colors')
    // The trigger is the `group` the chevron reads its open state from. Without
    // this marker the icon's `group-data-[panel-open]` variant matches nothing
    // and the chevron silently stops turning (APP-PAGES-CONTENT-049).
    expect(out).toMatch(/(?:^|\s)group(?:\s|$)/)
  })

  test('accordion icon uses muted tone + rotates 180deg when its panel opens', () => {
    const out = computeAccordionIconClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('transition-transform')
    // A duration must EXIST so the chevron turns rather than snapping; how
    // long it takes is a design decision, not a contract.
    expect(out).toMatch(/(?:^|\s)duration-/)
    // Reached THROUGH the trigger, not off the icon: Base UI stamps `data-open`
    // on the header and `data-panel-open` on the trigger, and the `<svg>` is
    // given neither — so a bare `data-[open]:rotate-180` here matches nothing.
    expect(out).toContain('group-data-[panel-open]:rotate-180')
    expect(out).not.toContain(' data-[open]:rotate-180')
    expect(out).toContain('shrink-0')
  })

  test('accordion panel uses muted foreground + overflow-hidden for height animation', () => {
    const out = computeAccordionPanelClasses()
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('overflow-hidden')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })

  /**
   * The rail width lives on the ROOT as a single grid TRACK precisely so an
   * author can re-proportion the whole set with one class: the author's track
   * REPLACES the recipe's rather than joining it and letting the stylesheet
   * pick a winner.
   */
  test('an author re-proportions the vertical rail with one grid-cols class', () => {
    const merged = resolveClasses(
      computeTabsRootClasses({ orientation: 'vertical' }),
      'md:grid-cols-[24rem_minmax(0,1fr)]'
    )
    expect(merged).toContain('md:grid-cols-[24rem_minmax(0,1fr)]')
    expect(merged.split(' ').filter((c) => c.startsWith('md:grid-cols-'))).toEqual([
      'md:grid-cols-[24rem_minmax(0,1fr)]',
    ])
  })

  /**
   * (b) A tab is keyboard-operable; its focus ring is a floor an author must
   * not be able to restyle away.
   */
  test('the tab focus ring survives an author trying to remove it', () => {
    const merged = resolveClasses(
      computeTabClasses(),
      undefined,
      'focus-visible:ring-0',
      'focus-visible:ring-2'
    )
    expect(merged).toContain('focus-visible:ring-2')
    expect(merged).not.toContain('focus-visible:ring-0')
  })

  test('an author padding replaces the tab-panel padding outright', () => {
    const merged = resolveClasses(computeTabPanelClasses(), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  test('each orientation and each disclosure recipe is non-empty where it should be', () => {
    const orientations = (['horizontal', 'vertical'] as const).map((orientation) =>
      computeTabsListClasses({ orientation })
    )
    expect(new Set(orientations).size).toBe(orientations.length)

    const panels = (['horizontal', 'vertical'] as const).map((orientation) =>
      computeTabPanelClasses({ orientation })
    )
    expect(new Set(panels).size).toBe(panels.length)

    const recipes = [
      computeAccordionRootClasses(),
      computeAccordionTriggerClasses(),
      computeAccordionIconClasses(),
      computeAccordionPanelClasses(),
    ]
    expect(new Set(recipes).size).toBe(recipes.length)
    for (const classes of [...orientations, ...panels, ...recipes]) {
      expect(classes.trim().length).toBeGreaterThan(0)
    }
  })
})
