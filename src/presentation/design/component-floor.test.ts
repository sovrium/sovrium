/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { BUILTIN_CSS_CANDIDATES } from '@/infrastructure/css/generated-css-assets.generated'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import {
  computeInputDefaultClasses,
  computeTextareaDefaultClasses,
} from '@/presentation/design/input-default-classes'
import { computeLinkClasses } from '@/presentation/design/interactive-content-default-classes'
import { computeSelectTriggerClasses } from '@/presentation/design/select-default-classes'
import {
  FLOORED_COMPONENT_TYPES,
  PART_FLOORED_COMPONENT_TYPES,
  YIELDING_COMPONENT_TYPES,
  componentFloorFor,
  componentPartFloorsFor,
  floorGivingWayTo,
} from './component-floor'

describe('componentFloorFor', () => {
  test('an unfloored type gets an empty string, not undefined', () => {
    // Callers concatenate without branching; `resolveClasses` reads `''` as
    // "no layer".
    expect(componentFloorFor('card')).toBe('')
    expect(componentFloorFor('not-a-component-type')).toBe('')
  })

  test('every floored type names a real focus affordance', () => {
    expect(FLOORED_COMPONENT_TYPES.length).toBeGreaterThan(0)
    for (const type of FLOORED_COMPONENT_TYPES) {
      expect(componentFloorFor(type)).toContain('focus-visible:')
    }
  })

  test('the floor is the RECIPE’s own block, not a copy of it', () => {
    // This is what makes the floor free: replaying a class the recipe already
    // emits can never introduce a utility the compiled stylesheet has not seen.
    // A drifted copy would emit a class with no CSS behind it and paint nothing.
    const buttonRecipe = computeButtonDefaultClasses({})
    for (const token of componentFloorFor('button').split(' ')) {
      expect(buttonRecipe).toContain(token)
    }
    const inputRecipe = computeInputDefaultClasses({})
    for (const token of componentFloorFor('input').split(' ')) {
      expect(inputRecipe).toContain(token)
    }
    const textareaRecipe = computeTextareaDefaultClasses({})
    for (const token of componentFloorFor('textarea').split(' ')) {
      expect(textareaRecipe).toContain(token)
    }
    const linkRecipe = computeLinkClasses()
    for (const token of componentFloorFor('link').split(' ')) {
      expect(linkRecipe).toContain(token)
    }
  })

  test('every floor token is already a build-time CSS candidate', () => {
    // The direct statement of the invariant above, against the corpus itself:
    // the floor may not widen `BUILTIN_CSS_CANDIDATES`, or an app declaring
    // `design.components` would carry classes the stylesheet never emitted.
    // Both tables, because both end up on a rendered element.
    const corpus = new Set(BUILTIN_CSS_CANDIDATES)
    for (const type of FLOORED_COMPONENT_TYPES) {
      for (const token of componentFloorFor(type).split(' ')) {
        expect(corpus.has(token)).toBe(true)
      }
    }
    for (const type of PART_FLOORED_COMPONENT_TYPES) {
      for (const classes of Object.values(componentPartFloorsFor(type))) {
        for (const token of classes.split(' ')) {
          expect(corpus.has(token)).toBe(true)
        }
      }
    }
  })

  test('the floor carries no hit-target, motion or disabled class', () => {
    // Each is left out for a reason the module doc gives. Pinned so a later
    // "completion" of the floor has to argue with the reason rather than
    // silently change every app's rendering.
    for (const type of FLOORED_COMPONENT_TYPES) {
      const floor = componentFloorFor(type)
      expect(floor).not.toContain('min-h-')
      expect(floor).not.toContain('motion-reduce:')
      expect(floor).not.toContain('disabled:')
    }
  })
})

describe('componentPartFloorsFor', () => {
  test('a type with no per-part floor gets an empty map, not undefined', () => {
    // Callers index the result and read a miss as "no layer", exactly as they
    // read `''` from the root table.
    expect(componentPartFloorsFor('button')).toEqual({})
    expect(componentPartFloorsFor('not-a-component-type')).toEqual({})
  })

  test('every part floor names a real focus affordance', () => {
    expect(PART_FLOORED_COMPONENT_TYPES.length).toBeGreaterThan(0)
    for (const type of PART_FLOORED_COMPONENT_TYPES) {
      const floors = componentPartFloorsFor(type)
      expect(Object.keys(floors).length).toBeGreaterThan(0)
      for (const classes of Object.values(floors)) {
        expect(classes).toContain('focus-visible:')
      }
    }
  })

  test('the select trigger floor is the SELECT recipe’s own block, not a copy', () => {
    // The same drift guard the root table gets, and it is what makes the
    // per-part floor free: replaying a class `computeSelectTriggerClasses`
    // already emits can never introduce a utility the stylesheet has not seen.
    // This is the one assertion that fails if the two strings drift apart.
    const triggerRecipe = computeSelectTriggerClasses()
    const triggerFloor = componentPartFloorsFor('select')['trigger']
    expect(triggerFloor).toBeDefined()
    for (const token of (triggerFloor ?? '').split(' ')) {
      expect(triggerRecipe).toContain(token)
    }
  })

  test('the language switcher link floor is the GHOST BUTTON recipe’s own block', () => {
    // The `toggle` variant draws its `<a>` with the ghost button at `sm`
    // (`render/page/language-switcher.tsx`), so that is the block to replay.
    const recipe = computePartButtonClasses({ variant: 'ghost', size: 'sm' })
    const floor = componentPartFloorsFor('language-switcher')['link']
    expect(floor).toBeDefined()
    for (const token of (floor ?? '').split(' ')) {
      expect(recipe).toContain(token)
    }
  })

  test('the form submit floor is the BUTTON recipe’s own block', () => {
    const recipe = computeButtonDefaultClasses({})
    const floor = componentPartFloorsFor('form')['submit']
    expect(floor).toBeDefined()
    for (const token of (floor ?? '').split(' ')) {
      expect(recipe).toContain(token)
    }
  })

  test('a per-part floor never lands on the root', () => {
    // `root` is the ROOT table's business, and a `root` key here would be a
    // second, differently-armed source for the same element — the shape the
    // module doc rules out.
    for (const type of PART_FLOORED_COMPONENT_TYPES) {
      expect(Object.keys(componentPartFloorsFor(type))).not.toContain('root')
    }
  })
})

describe('floorGivingWayTo', () => {
  const link = componentFloorFor('link')

  test('only the link floor yields; the control rings hold', () => {
    expect(YIELDING_COMPONENT_TYPES).toEqual(['link'])
  })

  test('no yielding token is shared with a floor that holds', () => {
    // The yield is read off the token, so a token in both a yielding and a
    // holding floor would make the holding one give way too.
    const holding = FLOORED_COMPONENT_TYPES.filter(
      (type) => !YIELDING_COMPONENT_TYPES.includes(type)
    )
    const yielding = new Set(
      YIELDING_COMPONENT_TYPES.flatMap((type) => componentFloorFor(type).split(' '))
    )
    for (const type of holding) {
      for (const token of componentFloorFor(type).split(' ')) {
        expect(yielding.has(token)).toBe(false)
      }
    }
  })

  test('an author who removes the focus underline takes the outline removal with it', () => {
    const out = floorGivingWayTo(
      link,
      undefined,
      'no-underline hover:no-underline focus-visible:no-underline'
    ).split(' ')
    expect(out).not.toContain('focus-visible:underline')
    expect(out).not.toContain('focus-visible:outline-none')
    expect(out).toContain('focus-visible:decoration-ring')
  })

  test('an operator focusVisible state removes it the same way', () => {
    const out = floorGivingWayTo(link, 'underline focus-visible:no-underline', undefined).split(' ')
    expect(out).not.toContain('focus-visible:underline')
    expect(out).not.toContain('focus-visible:outline-none')
  })

  test('a link whose layers say nothing about focus keeps the whole floor', () => {
    expect(floorGivingWayTo(link, 'font-medium', undefined)).toBe(link)
    expect(floorGivingWayTo(link, undefined, 'no-underline hover:no-underline')).toBe(link)
    expect(floorGivingWayTo(link)).toBe(link)
  })

  test('a button whose author removes its ring still gets the ring', () => {
    const ring = componentFloorFor('button')
    expect(floorGivingWayTo(ring, 'focus-visible:ring-0', 'focus-visible:ring-0')).toBe(ring)
  })

  test('a class that is not a yielding floor token rides through untouched', () => {
    expect(floorGivingWayTo(`animate-in ${link}`, undefined, 'focus-visible:no-underline')).toBe(
      'animate-in focus-visible:decoration-ring'
    )
  })
})

describe('floorGivingWayTo, beside an outline the layers draw', () => {
  const button = componentFloorFor('button')
  const outline =
    'focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-solid'

  test('an outline the entry draws takes the ring off, and clears the ring below', () => {
    const kept = floorGivingWayTo(button, outline).split(' ')
    expect(kept.filter((token) => /^focus-visible:ring-(?!0$)/.test(token))).toEqual([])
    expect(kept).toContain('focus-visible:ring-0')
  })

  test('the link floor clears the base ring the same way', () => {
    expect(floorGivingWayTo(componentFloorFor('link'), outline)).toContain('focus-visible:ring-0')
  })

  test('an outline the entry removes draws nothing, so the ring holds', () => {
    expect(floorGivingWayTo(button, 'focus-visible:outline-0')).toBe(button)
    expect(floorGivingWayTo(button, `${outline} focus-visible:outline-none`)).toBe(button)
  })

  test('a colour or an offset alone draws no outline', () => {
    expect(floorGivingWayTo(button, 'focus-visible:outline-offset-2')).toBe(button)
  })

  test('an outline nobody can see leaves the ring where it is', () => {
    // GIVEN: an outline set to draw, then hidden by its colour, its width or
    // a removal the cascade applies on top of it
    const hidden = [
      `${outline} focus-visible:outline-transparent`,
      `${outline} outline-transparent`,
      `${outline} focus-visible:outline-primary/0`,
      `${outline} focus-visible:outline-background`,
      'focus-visible:outline-[0px] focus-visible:outline-solid',
      'focus-visible:outline-2 outline-none',
      'focus-visible:outline-2 outline-hidden',
      `${outline} dark:focus-visible:outline-none`,
      `${outline} [&:focus-visible]:outline-0`,
    ]
    // WHEN / THEN: the floor keeps its ring for every one
    for (const setter of hidden) expect(floorGivingWayTo(button, setter)).toBe(button)
  })

  test('a bare removal the keyboard set overrides still lets the outline replace the ring', () => {
    // GIVEN: a base that clears the outline, and a focus-visible style and
    // colour that set it back
    const kept = floorGivingWayTo(
      button,
      `outline-none outline-transparent ${outline} focus-visible:outline-primary`
    )
    // WHEN / THEN: the outline is the indicator, the ring leaves
    expect(kept).toContain('focus-visible:ring-0')
  })
})
