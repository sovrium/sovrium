/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import type { Design } from '@/domain/models/app/design'

/**
 * One primitive an island draws inside its host: the engine type whose
 * `design.components` entry styles it, the variant it renders in, and the
 * recipe the island draws it with.
 */
export interface EngineDrawnPrimitive {
  readonly type: string
  readonly recipe: string
  readonly variant?: string
}

/**
 * The classes of the primitives an island draws, keyed by the island's own name
 * for each: the recipe, then the type's entry in the variant it renders in,
 * then the floor, resolved here so the island only applies a string. A
 * primitive whose type the app gives no entry is left out, so the island keeps
 * its recipe and its payload its bytes. A host's own part, drawn on the host
 * around it, still wins a conflict.
 *
 * @param design - The app's `design` key.
 * @param primitives - Each primitive the island draws, by its key.
 * @returns The resolved classes by key; empty when no primitive has an entry.
 */
export const engineDrawnClasses = (
  design: Design | undefined,
  primitives: Readonly<Record<string, EngineDrawnPrimitive>>
): Readonly<Record<string, string>> => {
  const components = design?.components as Readonly<Record<string, unknown>> | undefined
  return Object.fromEntries(
    Object.entries(primitives).flatMap(([key, { type, recipe, variant }]) =>
      components?.[type] === undefined
        ? []
        : [
            [
              key,
              resolveComponentClasses({
                design,
                type,
                defaults: recipe,
                ...(variant === undefined ? {} : { variant }),
              }),
            ],
          ]
    )
  )
}

/**
 * {@link engineDrawnClasses} as an island payload key, absent when empty.
 *
 * @param design - The app's `design` key.
 * @param primitives - Each primitive the island draws, by its key.
 * @returns `{ drawnClasses }`, or nothing.
 */
export const engineDrawnClassesProp = (
  design: Design | undefined,
  primitives: Readonly<Record<string, EngineDrawnPrimitive>>
): { readonly drawnClasses?: Readonly<Record<string, string>> } => {
  const drawnClasses = engineDrawnClasses(design, primitives)
  return Object.keys(drawnClasses).length === 0 ? {} : { drawnClasses }
}
