/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drift guard `component-recipe-defaults.ts` promises in its module note.
 *
 * That module reports only the button recipe's structural head, because what
 * follows it varies with the instance. This test asserts that every token of
 * the head appears VERBATIM in the real recipe's own output, so a recipe edit
 * fails a unit test instead of silently publishing a class list the renderer
 * never emitted.
 */

import { describe, expect, test } from 'bun:test'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import {
  BUTTON_ROOT_RECIPE_HEAD,
  RECIPE_ROOT_TYPES,
  recipeClassesFor,
} from './component-recipe-defaults'
import { computeInputDefaultClasses } from './input-default-classes'

describe('component-recipe-defaults', () => {
  test('the button head appears verbatim in the real recipe output', () => {
    // Containment and not equality: the head is deliberately the INVARIANT part
    // of the recipe. Everything after it varies with variant, size and state,
    // and a provenance read carries none of those.
    expect(computeButtonDefaultClasses()).toContain(BUTTON_ROOT_RECIPE_HEAD)
  })

  test('every token of the button head is a class of the real recipe', () => {
    // The containment above passes on a substring that straddles two classes;
    // this asserts each token is a whole class the recipe actually emits.
    const emitted = new Set(computeButtonDefaultClasses().split(' '))
    for (const token of BUTTON_ROOT_RECIPE_HEAD.split(' ')) {
      expect(emitted.has(token)).toBe(true)
    }
  })

  test('the head survives every variant, which is what makes it quotable', () => {
    // The claim the module makes about WHY it quotes the head rather than the
    // whole recipe. If a variant ever drops one of these classes, the head is
    // no longer variant-independent and the module's contract is broken.
    for (const variant of ['default', 'destructive', 'outline', 'fab'] as const) {
      expect(computeButtonDefaultClasses({ variant })).toContain(BUTTON_ROOT_RECIPE_HEAD)
    }
  })

  test('input and textarea report the recipe itself, not a copy of it', () => {
    // No drift possible here — the recipe is a sibling `presentation-design`
    // module, so the module calls it rather than quoting it. Pinned so a future
    // refactor that turns the call into a copy is caught.
    expect(recipeClassesFor('input')).toBe(computeInputDefaultClasses())
    expect(recipeClassesFor('textarea')).toBe(computeInputDefaultClasses())
  })

  test('a type with no quotable root recipe contributes no layer', () => {
    // `''` and not `undefined`: `resolveClassProvenance` treats an empty string
    // as "this layer contributed nothing" and omits it from the chain, which is
    // the honest answer for the ~86 types whose recipe lands on inner parts.
    expect(recipeClassesFor('badge')).toBe('')
    expect(recipeClassesFor('not-a-component-type')).toBe('')
  })

  test('only the root has an answer', () => {
    // Same boundary `component-floor.ts` draws: a type is in the table because
    // its recipe lands on the element that receives `className`. Nothing here
    // knows anything about an inner part.
    for (const type of RECIPE_ROOT_TYPES) {
      expect(recipeClassesFor(type, 'root').length).toBeGreaterThan(0)
      expect(recipeClassesFor(type, 'label')).toBe('')
    }
  })
})
