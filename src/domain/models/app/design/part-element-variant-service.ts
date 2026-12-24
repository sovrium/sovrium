/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts whose element no class list reaches, and the variant that carries
 * a part's classes to it from the nearest element one does reach.
 *
 * A command palette's group name is drawn by cmdk inside the group, as a
 * `[cmdk-group-heading]` element that takes no class of its own. The
 * `groupLabel` part therefore rides on the group, each token behind a
 * descendant variant that selects the heading. The renderer and the CSS
 * candidate harvest both prefix through {@link applyPartElementVariant}, so the
 * class on the element and the class in the stylesheet are one string.
 */

import { COMPONENT_STATES, type ComponentState } from '../component-style'
import { applyComponentStateVariant } from './components'

/** Engine type → part → the variant that reaches the part's element. */
export const PART_ELEMENT_VARIANTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  command: { groupLabel: '**:[[cmdk-group-heading]]' },
}

/**
 * Prefix every token of one part's class list with its element variant, or
 * return the list as it came when the part needs none.
 *
 * @param type - The engine component type.
 * @param part - The part name.
 * @param classes - The part's classes, its states already folded in.
 * @returns The class list as the element that carries it must hold it.
 */
export const applyPartElementVariant = (
  type: string,
  part: string,
  classes: string | undefined
): string => {
  const variant = PART_ELEMENT_VARIANTS[type]?.[part]
  const tokens = (classes ?? '').split(/\s+/).filter((token) => token.length > 0)
  return (variant === undefined ? tokens : tokens.map((token) => `${variant}:${token}`)).join(' ')
}

/** One part map's classes for `part`, as a string, or `undefined`. */
const partOf = (map: unknown, part: string): string | undefined => {
  if (map === null || typeof map !== 'object') return undefined
  const classes = (map as Record<string, unknown>)[part]
  return typeof classes === 'string' ? classes : undefined
}

/** The `variants` and `states` maps of one entry, each a part map. */
const variantMapsOf = (style: Readonly<Record<string, unknown>>): readonly unknown[] => {
  const { variants } = style
  return variants !== null && typeof variants === 'object'
    ? Object.values(variants as Readonly<Record<string, unknown>>)
    : []
}

/** One part's classes under every state of one entry, each behind its state variant. */
const stateClassesOf = (
  style: Readonly<Record<string, unknown>>,
  part: string
): readonly string[] => {
  const { states } = style
  if (states === null || typeof states !== 'object') return []
  return Object.entries(states as Record<string, unknown>).flatMap(([state, map]) => {
    const classes = partOf(map, part)
    return classes === undefined || !COMPONENT_STATES.includes(state as ComponentState)
      ? []
      : [applyComponentStateVariant(state as ComponentState, classes)]
  })
}

/**
 * Every class a `design.components` block emits behind a part element
 * variant, as the renderer writes it: what the plain harvest cannot see,
 * because the prefixed string appears nowhere in the config.
 *
 * @param components - The app's `design.components` block, if any.
 * @returns Every candidate token, unordered and possibly duplicated.
 */
export const partElementVariantCandidates = (components: unknown): readonly string[] => {
  if (components === null || typeof components !== 'object') return []
  return Object.entries(PART_ELEMENT_VARIANTS).flatMap(([type, parts]) => {
    const style = (components as Record<string, unknown>)[type]
    if (style === null || typeof style !== 'object') return []
    const entry = style as Record<string, unknown>
    return Object.keys(parts).flatMap((part) =>
      [
        partOf(entry['parts'], part),
        ...variantMapsOf(entry).map((map) => partOf(map, part)),
        ...stateClassesOf(entry, part),
      ]
        .filter((classes): classes is string => classes !== undefined)
        .flatMap((classes) => applyPartElementVariant(type, part, classes).split(' '))
        .filter((token) => token.length > 0)
    )
  })
}
