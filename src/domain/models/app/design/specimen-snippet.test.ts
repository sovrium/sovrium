/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogSpecimenComponent } from './catalog-specimens'
import { drawnPropsOf, specimenSnippet } from './specimen-snippet'
import type { Component } from '@/domain/models/app/pages/components'

const componentOf = (value: unknown): Component => value as Component

describe('specimenSnippet', () => {
  test('opens with the type and prints each scalar prop as a config line', () => {
    const snippet = specimenSnippet(
      'button',
      componentOf({ type: 'button', variant: 'destructive', label: 'Delete' })
    )
    expect(snippet.split('\n')[0]).toBe('type: button')
    expect(snippet).toContain('variant: destructive')
    expect(snippet).toContain('label: Delete')
  })

  test('nests a structure by indentation rather than by quoting it', () => {
    // A READING surface: the output has to look like the config file, which is
    // why this is hand-rolled rather than routed through a YAML serialiser that
    // would emit correct YAML with quoting a reader then has to decode.
    const snippet = specimenSnippet(
      'text',
      componentOf({ type: 'text', props: { className: 'text-sm' } })
    )
    expect(snippet).toContain('props:')
    expect(snippet).toContain('  className: text-sm')
    expect(snippet).not.toContain('"')
  })

  test('omits the illustrative `children`, which document the filling and not the type', () => {
    // The catalogue invents cards reading "One" and "Two" so a container has any
    // shape at all. Printing them would document the illustration.
    const snippet = specimenSnippet(
      'container',
      componentOf({
        type: 'container',
        element: 'div',
        children: [{ type: 'text', content: 'One' }],
      })
    )
    expect(snippet).toContain('element: div')
    expect(snippet).not.toContain('One')
  })
})

describe('drawnPropsOf', () => {
  test('reports the scalars by LEAF key, flattened out of their nesting', () => {
    // Flattened by leaf rather than by path because the assertion it feeds is
    // "the snippet mentions this prop", and the snippet prints leaf keys.
    const props = JSON.parse(
      drawnPropsOf(componentOf({ type: 'button', variant: 'ghost', props: { disabled: true } }))
    ) as Record<string, unknown>
    expect(props).toEqual({ variant: 'ghost', disabled: true })
  })

  test('is EMPTY for a component carrying nothing but its own type', () => {
    expect(JSON.parse(drawnPropsOf(componentOf({ type: 'separator' })))).toEqual({})
  })
})

describe('the anti-drift pairing', () => {
  test('every prop a real catalogue specimen was drawn with appears in its snippet', () => {
    // THE INVARIANT THE TWO EXIST FOR, run against the shipped catalogue rather
    // than a fixture: they are two projections of ONE component definition, so
    // a walker that diverged from the other would show up here on a real type
    // before it showed up on a page. An admin design system spec reads the same
    // pairing back off the rendered document.
    // Four types that actually carry scalars, verified by the floor below.
    // `card` is deliberately NOT among them: its specimen carries only
    // `children`, which the walker omits, so it reports zero drawn props and
    // would make this loop pass by having nothing to compare.
    const drawn = ['button', 'input', 'checkbox', 'alert'] as const
    for (const type of drawn) {
      const component = catalogSpecimenComponent(type)
      expect(component, `${type} has no catalogue specimen to pair`).toBeDefined()
      if (component === undefined) continue

      const snippet = specimenSnippet(type, component)
      const props = JSON.parse(drawnPropsOf(component)) as Record<string, unknown>
      // The comparison is only worth anything where something was drawn.
      expect(
        Object.keys(props).length,
        `${type} reports no drawn props, so the pairing is vacuous here`
      ).toBeGreaterThan(0)
      for (const [key, value] of Object.entries(props)) {
        expect(snippet, `${type}: prop '${key}' was drawn and is not in the snippet`).toContain(key)
        expect(snippet, `${type}: value of '${key}' was drawn and is not in the snippet`).toContain(
          String(value)
        )
      }
    }
  })
})
