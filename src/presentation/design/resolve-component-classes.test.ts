/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { componentFloorFor } from './component-floor'
import {
  resolveClassProvenance,
  resolveComponentClasses,
  resolveComponentStyle,
} from './resolve-component-classes'
import type { Design } from '@/domain/models/app/design'

const design = (components: unknown): Design => ({ components }) as unknown as Design

describe('resolveComponentStyle', () => {
  test('an app with no design resolves to nothing, floor included', () => {
    // The load-bearing half is the FLOOR being empty. An always-on floor would
    // change the class list of every app that never declared this key, which is
    // exactly what a design components spec refuses.
    expect(resolveComponentStyle(undefined, 'button')).toEqual({
      replace: false,
      root: '',
      parts: {},
      floor: '',
      partFloors: {},
    })
    expect(resolveComponentStyle(design({}), 'button').floor).toBe('')
  })

  test('a text element rule sits after the root and before the variant and the states', () => {
    const block = design({
      text: {
        parts: { root: 'r' },
        elements: { h2: 'e' },
        variants: { muted: { root: 'v' } },
        states: { hover: { root: 's' } },
      },
    })
    expect(resolveComponentStyle(block, 'text', 'muted', undefined, 'h2').root).toBe(
      'r e v hover:s'
    )
    // Another element, or no element, takes no element rule.
    expect(resolveComponentStyle(block, 'text', undefined, undefined, 'p').root).toBe('r hover:s')
  })

  test('several variants apply in order, the later one after the earlier', () => {
    const d = design({
      badge: {
        variants: {
          success: { root: 'rounded-none border-[7px]' },
          status: { root: 'border-[5px]' },
        },
      },
    })
    expect(resolveComponentStyle(d, 'badge', ['success', 'status']).root).toBe(
      'rounded-none border-[7px] border-[5px]'
    )
    expect(resolveComponentStyle(d, 'badge', 'success').root).toBe('rounded-none border-[7px]')
  })

  test('a declared block arms the floor for a floored type', () => {
    const resolved = resolveComponentStyle(design({ button: { parts: { root: 'p-2' } } }), 'button')
    expect(resolved.root).toBe('p-2')
    expect(resolved.floor).toBe(componentFloorFor('button'))
  })

  test('`replace: true` alone still arms the floor — that is the case that needs it', () => {
    // `replace` drops the recipe, and the recipe is where the focus ring lives.
    // A floor that only appeared alongside `parts` would leave the one config
    // that removes the ring wholesale unprotected.
    const resolved = resolveComponentStyle(design({ button: { replace: true } }), 'button')
    expect(resolved.replace).toBe(true)
    expect(resolved.floor).toBe(componentFloorFor('button'))
  })

  test('a type with no floor entry declares one anyway and gets none', () => {
    expect(resolveComponentStyle(design({ card: { parts: { root: 'p-2' } } }), 'card').floor).toBe(
      ''
    )
  })

  test('states are prefixed here and nowhere else', () => {
    const resolved = resolveComponentStyle(
      design({
        button: { states: { hover: { root: 'opacity-90' }, focusVisible: { root: 'z-10' } } },
      }),
      'button'
    )
    expect(resolved.root).toContain('hover:opacity-90')
    expect(resolved.root).toContain('focus-visible:z-10')
  })

  test('a state token keeping a responsive prefix is prefixed in front of it', () => {
    const resolved = resolveComponentStyle(
      design({ button: { states: { hover: { root: 'md:opacity-90' } } } }),
      'button'
    )
    expect(resolved.root).toBe('hover:md:opacity-90')
  })

  test('only the ACTIVE variant contributes', () => {
    const block = design({
      button: { parts: { root: 'p-2' }, variants: { destructive: { root: 'border-2' } } },
    })
    expect(resolveComponentStyle(block, 'button', 'destructive').root).toBe('p-2 border-2')
    expect(resolveComponentStyle(block, 'button', 'outline').root).toBe('p-2')
    expect(resolveComponentStyle(block, 'button').root).toBe('p-2')
  })

  test('non-root parts are carried separately from the root', () => {
    const resolved = resolveComponentStyle(
      design({
        table: { parts: { root: 'p-2', header: 'font-bold', cell: 'tabular-nums' } },
      }),
      'table'
    )
    expect(resolved.root).toBe('p-2')
    expect(resolved.parts).toEqual({ header: 'font-bold', cell: 'tabular-nums' })
  })
})

describe('resolveComponentClasses', () => {
  test('the operator beats the recipe and loses to the author', () => {
    expect(
      resolveComponentClasses({
        design: design({ button: { parts: { root: 'p-4' } } }),
        type: 'button',
        defaults: 'p-1',
        author: 'p-8',
      })
    ).toContain('p-8')
    expect(
      resolveComponentClasses({
        design: design({ button: { parts: { root: 'p-4' } } }),
        type: 'button',
        defaults: 'p-1',
      })
    ).toContain('p-4')
  })

  test('the floor beats an operator who removes the focus ring', () => {
    const out = resolveComponentClasses({
      design: design({ button: { states: { focusVisible: { root: 'ring-0' } } } }),
      type: 'button',
      defaults: '',
    })
    expect(out).toContain('focus-visible:ring-3')
    expect(out).not.toContain('focus-visible:ring-0')
  })

  test('`replace: true` drops the recipe and keeps the operator and the floor', () => {
    const out = resolveComponentClasses({
      design: design({ button: { parts: { root: 'p-2' }, replace: true } }),
      type: 'button',
      defaults: 'bg-red-500',
    })
    expect(out).not.toContain('bg-red-500')
    expect(out).toContain('p-2')
    expect(out).toContain('focus-visible:ring-3')
  })

  test('a non-root part carries no floor', () => {
    const out = resolveComponentClasses({
      design: design({ button: { parts: { label: 'italic' } } }),
      type: 'button',
      part: 'label',
      defaults: 'text-md',
    })
    expect(out).toBe('text-md italic')
  })

  test('a link author who removes the focus underline is not underlined on focus', () => {
    const out = resolveComponentClasses({
      design: design({ link: { parts: { root: 'font-medium' } } }),
      type: 'link',
      author: 'no-underline hover:no-underline focus-visible:no-underline',
    }).split(' ')
    expect(out).toContain('focus-visible:no-underline')
    expect(out).not.toContain('focus-visible:underline')
    expect(out).not.toContain('focus-visible:outline-none')
  })

  test('a link recipe whose focusVisible state removes the underline wins over the floor', () => {
    const out = resolveComponentClasses({
      design: design({
        link: { parts: { root: 'underline' }, states: { focusVisible: { root: 'no-underline' } } },
      }),
      type: 'link',
    }).split(' ')
    expect(out).toContain('focus-visible:no-underline')
    expect(out).not.toContain('focus-visible:underline')
    expect(out).not.toContain('focus-visible:outline-none')
  })

  test('a link that says nothing about focus keeps the engine floor', () => {
    const out = resolveComponentClasses({
      design: design({ link: { parts: { root: 'font-medium' } } }),
      type: 'link',
    })
    expect(out).toBe(`font-medium ${componentFloorFor('link')}`)
  })

  test('a button author who removes the ring still gets the ring', () => {
    const out = resolveComponentClasses({
      design: design({ button: { parts: { root: 'p-2' } } }),
      type: 'button',
      author: 'focus-visible:ring-0',
    })
    expect(out).toContain('focus-visible:ring-3')
    expect(out).not.toContain('focus-visible:ring-0')
  })

  test('an app declaring nothing gets its defaults back unchanged', () => {
    expect(resolveComponentClasses({ type: 'button', defaults: 'p-1 flex' })).toBe('p-1 flex')
  })
})

describe('resolveClassProvenance', () => {
  test('reports one entry per contributing layer, in precedence order', () => {
    expect(
      resolveClassProvenance({
        design: design({ button: { parts: { root: 'rounded-none' } } }),
        type: 'button',
        defaults: 'p-1',
      })
    ).toEqual([
      { source: 'default', classes: 'p-1' },
      { source: 'app', classes: 'rounded-none' },
      { source: 'floor', classes: componentFloorFor('button') },
    ])
  })

  test('reports the link floor that applied, after it gave way', () => {
    expect(
      resolveClassProvenance({
        design: design({ link: { states: { focusVisible: { root: 'no-underline' } } } }),
        type: 'link',
      })
    ).toEqual([
      { source: 'app', classes: 'focus-visible:no-underline' },
      { source: 'floor', classes: 'focus-visible:decoration-ring' },
    ])
  })

  test('omits a layer that contributes nothing rather than reporting it empty', () => {
    expect(resolveClassProvenance({ type: 'button', defaults: 'p-1' })).toEqual([
      { source: 'default', classes: 'p-1' },
    ])
  })

  test('under `replace` the default layer is absent, which is the whole readback', () => {
    const entries = resolveClassProvenance({
      design: design({ button: { parts: { root: 'p-2' }, replace: true } }),
      type: 'button',
      defaults: 'bg-red-500',
    })
    expect(entries.map((entry) => entry.source)).toEqual(['app', 'floor'])
  })
})

describe('an instance’s own classes', () => {
  const design = { components: { sidebar: { parts: { link: 'h-8' } } } } as unknown as Design

  test('land after design.components on the same part, so they win', () => {
    const resolution = resolveComponentStyle(design, 'sidebar', undefined, {
      parts: { link: 'h-10' },
    })
    expect(resolution.parts['link']).toBe('h-8 h-10')
  })

  test('apply alone, with their state prefixed', () => {
    const resolution = resolveComponentStyle(undefined, 'sidebar', undefined, {
      states: { current: { link: 'bg-primary-subtle' } },
    })
    expect(resolution.parts['link']).toBe('aria-[current=page]:bg-primary-subtle')
  })
})
