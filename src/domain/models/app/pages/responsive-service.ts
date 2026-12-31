/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A breakpoint key of a component's `responsive` overrides: `mobile` is the
 * base, the rest are Tailwind's min-width breakpoints, narrowest first.
 */
export type ResponsiveBreakpoint = 'mobile' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'

/** The breakpoints of a `responsive` block, narrowest first. */
export const RESPONSIVE_BREAKPOINTS: readonly ResponsiveBreakpoint[] = [
  'mobile',
  'sm',
  'md',
  'lg',
  'xl',
  '2xl',
]

/** How a breakpoint variant is displayed while it is the one shown. */
export type ResponsiveVariantDisplay = 'block' | 'inline-block'

/**
 * The classes that show one breakpoint's variant (its content or its children)
 * only between its own breakpoint and the next breakpoint that overrides the
 * same thing: hidden below its own, shown in range, hidden from the next.
 *
 * A text variant is shown `inline-block` and starts from it on mobile; a
 * children variant is shown `block`.
 *
 * @param breakpoint - The breakpoint this variant belongs to.
 * @param nextBreakpoint - The next wider breakpoint carrying a variant, if any.
 * @param display - How the variant is displayed while shown.
 * @returns The space-separated visibility classes.
 */
export const responsiveVariantVisibilityClass = (
  breakpoint: ResponsiveBreakpoint,
  nextBreakpoint: ResponsiveBreakpoint | undefined,
  display: ResponsiveVariantDisplay
): string => {
  if (nextBreakpoint === undefined) {
    return breakpoint === 'mobile' ? display : `max-${breakpoint}:hidden ${breakpoint}:${display}`
  }
  const upTo = `max-${nextBreakpoint}:${display} ${nextBreakpoint}:hidden`
  if (breakpoint === 'mobile') return display === 'inline-block' ? `inline-block ${upTo}` : upTo
  return `max-${breakpoint}:hidden ${breakpoint}:${display} ${upTo}`
}

type Overrides = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is Overrides =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const tokens = (classes: string): readonly string[] => classes.split(/\s+/).filter(Boolean)

/** The visibility classes of every variant overriding `key`, in breakpoint order. */
const variantClasses = (
  responsive: Overrides,
  key: 'content' | 'children',
  display: ResponsiveVariantDisplay
): readonly string[] => {
  const carrying = RESPONSIVE_BREAKPOINTS.filter(
    (bp) => isRecord(responsive[bp]) && (responsive[bp] as Overrides)[key] !== undefined
  )
  return carrying.flatMap((bp, index) =>
    tokens(responsiveVariantVisibilityClass(bp, carrying[index + 1], display))
  )
}

/**
 * Every class a per-breakpoint `visible` flag can draw: the two shortcut
 * patterns (`max-lg:hidden`, `lg:hidden`), `max-sm:hidden` for a hidden mobile,
 * and `<bp>:inline` / `<bp>:hidden` for each wider breakpoint.
 */
const visibleFlagClasses = (responsive: Overrides): readonly string[] => {
  const flagged = RESPONSIVE_BREAKPOINTS.filter(
    (bp) => isRecord(responsive[bp]) && (responsive[bp] as Overrides)['visible'] !== undefined
  )
  if (flagged.length === 0) return []
  return [
    'max-sm:hidden',
    'max-lg:hidden',
    'lg:hidden',
    ...flagged.flatMap((bp) => (bp === 'mobile' ? [] : [`${bp}:inline`, `${bp}:hidden`])),
  ]
}

/** A wider breakpoint's `props.className`, each token under that breakpoint's prefix. */
const prefixedClassNames = (responsive: Overrides): readonly string[] =>
  RESPONSIVE_BREAKPOINTS.filter((bp) => bp !== 'mobile').flatMap((bp) => {
    const overrides = responsive[bp]
    const props = isRecord(overrides) ? overrides['props'] : undefined
    const className = isRecord(props) ? props['className'] : undefined
    return typeof className === 'string' ? tokens(className).map((cls) => `${bp}:${cls}`) : []
  })

const blockCandidates = (responsive: Overrides): readonly string[] => [
  ...variantClasses(responsive, 'content', 'inline-block'),
  ...variantClasses(responsive, 'children', 'block'),
  ...visibleFlagClasses(responsive),
  ...prefixedClassNames(responsive),
]

/**
 * Every Tailwind class the `responsive` blocks of an app make the renderer
 * draw: the visibility classes of its content and children variants and of its
 * `visible` flags, and its wider breakpoints' `className` overrides under their
 * breakpoint prefix.
 *
 * The renderer composes these from the breakpoint names at run time, so the
 * build-time candidate scan never reads them and a page that draws no other
 * component using them would ship a stylesheet without them: every variant
 * shown at once.
 *
 * @param node - The app config, or any subtree of it.
 * @returns Every candidate token, unordered and possibly duplicated.
 */
export const responsiveClassCandidates = (node: unknown): readonly string[] => {
  if (Array.isArray(node)) return node.flatMap(responsiveClassCandidates)
  if (!isRecord(node)) return []
  return Object.entries(node).flatMap(([key, value]) => [
    ...(key === 'responsive' && isRecord(value) ? blockCandidates(value) : []),
    ...responsiveClassCandidates(value),
  ])
}
