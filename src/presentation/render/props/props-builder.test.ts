/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildElementProps } from './props-builder'
import type { ElementPropsConfig } from './props-builder-config'

/**
 * The contentless-placeholder styles, and the one property that must not be
 * one.
 *
 * `buildEmptyElementStyles` gives a component reference with no children a 1x1
 * minimum so an empty box is still findable on the page. It must not put an
 * inline `display: inline-block` alongside it.
 *
 * An INLINE `display` beats every class-based display utility. A recipe asking
 * for `inline-flex items-center justify-center gap-1` would get a box that is
 * not a flex container at all: `align-items`, `justify-content` and `gap` would
 * all survive into the computed style and paint NOTHING. The same holds of an
 * image's `hidden` / `dark:hidden` / `dark:block`.
 *
 * The minimum SIZES are load-bearing: without them a genuinely empty component
 * reference collapses to a zero box and becomes unfindable. These tests pin
 * both halves, the sizes kept and the `display` left out.
 */
const baseConfig = (overrides: Partial<ElementPropsConfig>): ElementPropsConfig => ({
  type: 'container',
  substitutedProps: undefined,
  finalClassName: undefined,
  styleWithShadow: undefined,
  componentName: undefined,
  componentInstanceIndex: undefined,
  firstTranslationKey: undefined,
  translationData: undefined,
  hasContent: false,
  hasChildren: false,
  design: undefined,
  ...overrides,
})

const styleOf = (props: Record<string, unknown>): Record<string, unknown> =>
  (props['style'] as Record<string, unknown> | undefined) ?? {}

describe('buildElementProps — the contentless placeholder', () => {
  test('a contentless component reference whose recipe declares a flex display gets NO inline display', () => {
    // The `kbd` shape: a component reference with no children, carrying the
    // recipe that makes it a flex row with a gap.
    const props = buildElementProps(
      baseConfig({
        type: 'kbd',
        componentName: 'shortcut',
        finalClassName: 'inline-flex items-center gap-1 align-middle',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
  })

  test('an indexed child whose recipe declares a flex display gets NO inline display either', () => {
    // The `preview` and `swatch` shape: not a named component reference but a
    // positional child, which reaches the same branch.
    const props = buildElementProps(
      baseConfig({
        type: 'preview',
        childIndex: 0,
        finalClassName: 'flex flex-col items-start gap-2',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
  })

  test('the 1x1 minimum survives, so an empty reference is still findable', () => {
    const props = buildElementProps(
      baseConfig({
        type: 'kbd',
        componentName: 'shortcut',
        finalClassName: 'inline-flex items-center gap-1',
      })
    )

    expect(styleOf(props)).toMatchObject({ minHeight: '1px', minWidth: '1px' })
  })

  test('an author style still reaches the element beside the minimum', () => {
    // The style object is a merge, not a replacement: dropping `display` must
    // not drop what the author asked for.
    const props = buildElementProps(
      baseConfig({
        type: 'kbd',
        componentName: 'shortcut',
        finalClassName: 'inline-flex gap-1',
        styleWithShadow: { boxShadow: '0 1px 2px rgba(0,0,0,0.1)' },
      })
    )

    expect(styleOf(props)).toMatchObject({
      boxShadow: '0 1px 2px rgba(0,0,0,0.1)',
      minHeight: '1px',
      minWidth: '1px',
    })
  })

  test('a component reference WITH content is untouched, as it always was', () => {
    // The control: `hasContent` short-circuits the whole branch.
    const props = buildElementProps(
      baseConfig({
        type: 'kbd',
        componentName: 'shortcut',
        finalClassName: 'inline-flex gap-1',
        hasContent: true,
      })
    )

    expect(props['style']).toBeUndefined()
  })

  test('a contentless child of a type that draws NO display of its own keeps the inline one', () => {
    // The other half of the rule.
    //
    // `min-width` and `min-height` do not apply to a non-replaced INLINE box
    // (CSS 2.1 §10.4), so the 1x1 minimum pinned two tests above rides on that
    // display. An empty `text` child renders `<span
    // data-component-type="text"></span>` with no recipe and no className at
    // all; without its display it collapses to a zero box, which Playwright
    // reports as `hidden`.
    //
    // `APP-COMPONENTS-CHILDREN-LANG-REGRESSION` asserts the same of four
    // positional children in a browser; this test says it in a unit run.
    const props = buildElementProps(
      baseConfig({ type: 'text', childIndex: 1, finalClassName: undefined })
    )

    expect(styleOf(props)).toMatchObject({
      display: 'inline-block',
      minHeight: '1px',
      minWidth: '1px',
    })
  })

  test('a nested status badge keeps the flex box its dot and its label are spaced by', () => {
    // The shape a status chip has on a page: nested in a row, so it is a
    // positional child, and contentless because its dot and its label are
    // rendered CHILDREN rather than a textual `content` prop. That combination
    // sends it down this branch, where an inline display would make `gap-1.5`
    // inert and paint the dot flush against the glyph.
    //
    // It is pinned separately from the loop below because the className is the
    // point: the recipe asks for a flex box, and a bare `baseConfig({ type:
    // 'badge' })` would pass this even if the carve-out were keyed on something
    // else entirely.
    const props = buildElementProps(
      baseConfig({
        type: 'badge',
        childIndex: 0,
        finalClassName: 'inline-flex items-center gap-1.5 px-2 py-0.5',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
    expect(styleOf(props)).toMatchObject({ minHeight: '1px', minWidth: '1px' })
  })

  test('every type that draws its own display is carved out, not only the one measured first', () => {
    // `kbd` is covered by the two tests at the top of this file; `avatar`,
    // `preview`, `swatch`, `badge` and `form` reach the same branch for the
    // same reason and are pinned together, so a partial carve-out cannot pass.
    for (const type of [
      'avatar',
      'preview',
      'swatch',
      'badge',
      'form',
      'separator',
      'item',
      'button',
    ] as const) {
      const props = buildElementProps(baseConfig({ type, childIndex: 0 }))

      expect(styleOf(props), `${type} was handed an inline display`).not.toHaveProperty('display')
    }
  })

  test('a nested form keeps the column its fields and its submit are spaced by', () => {
    // The shape a console form has: nested inside a card, so it is a positional
    // child, and contentless because its body comes from `fields` rather than
    // from `children` or a `content` prop — which is true of EVERY form, not
    // just this one.
    //
    // Pinned separately from the loop above because the className is the point.
    // `computeFormClasses` asks for a flex column with a gap; an inline display
    // would overrule it, and as a flex item of the card it would blockify to
    // `block`, so the gap would paint nothing and the submit would touch the
    // last input.
    const props = buildElementProps(
      baseConfig({
        type: 'form',
        childIndex: 0,
        finalClassName: 'flex w-full flex-col gap-3.5',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
  })

  test('an image is still handed its display back to the className', () => {
    // A dual-image `dark:hidden` / `dark:block` lockup would show BOTH images
    // if an inline display beat the class.
    const props = buildElementProps(
      baseConfig({ type: 'image', childIndex: 0, finalClassName: 'dark:hidden h-8 w-auto' })
    )

    expect(props['style']).toBeUndefined()
  })
})

/**
 * The SECOND source of an already-declared display: the author's own className.
 *
 * `SELF_DISPLAYING_TYPES` above answers "does this TYPE's renderer draw its own
 * display", and it has to be a hand-kept list because the root recipe is merged
 * after `buildElementProps` runs. `finalClassName` answers "did the AUTHOR
 * declare one": it IS the author layer.
 *
 * A `text` filled at runtime by an action's `onSuccess.status` carries no
 * authored `content`, so `hasContent` is false and it reaches the contentless
 * branch — while the author, knowing the box is empty until the write answers,
 * writes `empty:hidden` so it does not sit in the layout meanwhile. An inline
 * `display:inline-block` would beat that class: the empty span would be
 * "visible", and every `toBeVisible()` barrier waiting for that write would
 * pass instantly against a span holding `""`.
 *
 * `empty:hidden!` escapes it either way, because `!important` in an author
 * stylesheet outranks a non-important inline declaration.
 */
describe('buildElementProps — a display the AUTHOR declared', () => {
  test('a runtime-filled text that hides itself when empty gets NO inline display', () => {
    // At its narrowest: the placeholder must not resurrect a box the author
    // asked to disappear while it has nothing to say.
    const props = buildElementProps(
      baseConfig({
        type: 'text',
        childIndex: 0,
        finalClassName: 'text-foreground font-mono text-sm break-all empty:hidden',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
  })

  test('the 1x1 minimum is still stamped, because it costs a hidden box nothing', () => {
    // Only the `display` key is withheld. A `display:none` element generates no
    // box for a minimum to apply to, so keeping the two sizes costs it nothing.
    const props = buildElementProps(
      baseConfig({ type: 'text', childIndex: 0, finalClassName: 'empty:hidden' })
    )

    expect(styleOf(props)).toMatchObject({ minHeight: '1px', minWidth: '1px' })
  })

  test('the important-marked spelling behaves identically to the plain one', () => {
    // `empty:hidden!` outranks an inline declaration rather than avoiding it,
    // so the marker is unnecessary here; it must not be wrong.
    const props = buildElementProps(
      baseConfig({
        type: 'text',
        childIndex: 0,
        finalClassName: 'text-foreground-subtle truncate text-xs empty:hidden!',
      })
    )

    expect(styleOf(props)).not.toHaveProperty('display')
  })

  test('a display under any variant is still a declared display', () => {
    // Variants are how a conditional display is written, and a conditional
    // display is the one an inline declaration can most easily make unreachable.
    // The utility is read off the LAST colon, so an arbitrary variant — whose
    // own colons sit inside its brackets — resolves too.
    for (const className of [
      'hidden',
      'dark:hidden',
      'md:flex',
      'md:dark:grid',
      '[&:not(:first-child)]:block',
      'group-hover:inline-flex',
    ]) {
      const props = buildElementProps(
        baseConfig({ type: 'text', childIndex: 0, finalClassName: className })
      )

      expect(styleOf(props), `${className} was overruled`).not.toHaveProperty('display')
    }
  })

  test('a className that declares no display is untouched', () => {
    // Colour, spacing and typography say nothing about display, so the
    // placeholder must still supply one or the 1x1 minimum has no box to apply
    // to (CSS 2.1 §10.4).
    for (const className of [
      'text-foreground font-mono text-sm break-all',
      'gap-2 items-center px-2 py-0.5',
      // Near-misses on purpose: `table-auto` sets table-layout and `inline-size`
      // is a sizing property — neither is the `table` or `inline` utility.
      'table-auto',
      'truncate',
    ]) {
      const props = buildElementProps(
        baseConfig({ type: 'text', childIndex: 0, finalClassName: className })
      )

      expect(styleOf(props), `${className} lost its placeholder display`).toMatchObject({
        display: 'inline-block',
        minHeight: '1px',
        minWidth: '1px',
      })
    }
  })

  test('an element with content is untouched whatever its className says', () => {
    // The control: `hasContent` short-circuits before either source is consulted.
    const props = buildElementProps(
      baseConfig({
        type: 'text',
        childIndex: 0,
        finalClassName: 'empty:hidden',
        hasContent: true,
      })
    )

    expect(props['style']).toBeUndefined()
  })
})

describe('buildElementProps — a template root test id', () => {
  test('an author data-testid wins over the component-<name> default', () => {
    const props = buildElementProps(
      baseConfig({
        componentName: 'pricing-card',
        componentInstanceIndex: 0,
        substitutedProps: { 'data-testid': 'plan-starter' },
      })
    )
    expect(props['data-testid']).toBe('plan-starter')
    expect(props['data-component']).toBe('pricing-card')
  })

  test('a template naming no test id keeps the derived one', () => {
    expect(buildElementProps(baseConfig({ componentName: 'feature-badge' }))['data-testid']).toBe(
      'component-feature-badge'
    )
    expect(
      buildElementProps(baseConfig({ componentName: 'feature-badge', componentInstanceIndex: 1 }))[
        'data-testid'
      ]
    ).toBe('component-feature-badge-1')
  })
})

const referencedRole = (element: string | undefined): unknown =>
  buildElementProps(
    baseConfig({
      componentName: 'project-part',
      hasChildren: true,
      hasContent: true,
      ...(element !== undefined && { element }),
    })
  )['role']

describe('buildElementProps — the group role of a template container', () => {
  test('a plain container with children groups them', () => {
    expect(referencedRole(undefined)).toBe('group')
    expect(referencedRole('div')).toBe('group')
  })

  test('a container drawn as a landmark element keeps its native role', () => {
    for (const element of ['header', 'footer', 'nav', 'main', 'aside', 'section', 'article']) {
      expect(referencedRole(element)).toBeUndefined()
    }
  })
})
