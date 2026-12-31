/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validatePreviewOptionPaths } from './preview-option-validation'
import { schemaOptionTree } from './schema-option-tree'

/** One page holding the given components, in the shape the walk reads. */
const app = (components: readonly unknown[]) => ({
  name: 'preview-option-validation',
  pages: [{ name: 'Kit', path: '/kit', components }],
})

const preview = (subject: Record<string, unknown>) => ({ type: 'preview', subject })

describe('validatePreviewOptionPaths', () => {
  test('accepts an option the subject type publishes', () => {
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'badge', option: 'badgeVariant', value: 'outline' })])
      )
    ).toEqual([])
  })

  /**
   * `type` is the discriminator of every component and an option of none, and
   * it is the one path an author reaches for because it LOOKS like a property
   * of the badge: a write there would land on the drawn node's own type, so it
   * is refused.
   */
  test('refuses an option path the subject type does not publish', () => {
    const errors = validatePreviewOptionPaths(
      app([preview({ type: 'badge', option: 'type', value: 'form' })])
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('"type"')
    expect(errors[0]).toContain('"badge"')
  })

  /** The refusal has to be actionable, so it names what the type does publish. */
  test('names the paths the type does publish', () => {
    const [error] = validatePreviewOptionPaths(
      app([preview({ type: 'badge', option: 'nope', value: 'x' })])
    )
    expect(error).toContain('badgeVariant')
  })

  /**
   * The catalogue guard is not politeness: `schemaOptionTree`'s cache is
   * bounded BY the catalogue, and its docstring makes the caller's check
   * load-bearing. An uncatalogued type is also already refused by the subject
   * rule inside `AppSchema`, so reporting it again would print two sentences
   * about one line.
   */
  test('stays silent on a type outside the catalogue', () => {
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'not-a-component-type', option: 'whatever', value: 'x' })])
      )
    ).toEqual([])
  })

  test('defers a subject type resolved from the route or a row', () => {
    expect(
      validatePreviewOptionPaths(
        app([
          preview({ type: '$param.type', option: 'type', value: 'form' }),
          preview({ type: '$record.type', option: 'type', value: 'form' }),
        ])
      )
    ).toEqual([])
  })

  test('defers an option path resolved from a row', () => {
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'badge', option: '$record.path', value: 'outline' })])
      )
    ).toEqual([])
  })

  test('finds a preview nested inside a container', () => {
    const errors = validatePreviewOptionPaths(
      app([
        {
          type: 'container',
          children: [preview({ type: 'badge', option: 'type', value: 'form' })],
        },
      ])
    )
    expect(errors).toHaveLength(1)
  })

  test('reports every offender rather than the first', () => {
    expect(
      validatePreviewOptionPaths(
        app([
          preview({ type: 'badge', option: 'type', value: 'form' }),
          preview({ type: 'swatch', option: 'type', value: 'form' }),
        ])
      )
    ).toHaveLength(2)
  })

  test('accepts a nested path the walk publishes', () => {
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'table', option: 'columns[].format', value: 'currency' })])
      )
    ).toEqual([])
  })

  test('says nothing about a config with no pages and no previews', () => {
    expect(validatePreviewOptionPaths({ name: 'bare' })).toEqual([])
    expect(validatePreviewOptionPaths(undefined)).toEqual([])
    expect(validatePreviewOptionPaths(app([{ type: 'text', content: 'hello' }]))).toEqual([])
  })

  /**
   * The premise the exact-match rule rests on, asserted rather than assumed: a
   * complete walk means an unpublished path is genuinely unpublished, not
   * merely deeper than the introspection went. Should a type ever cap, the
   * `capped` arm in `publishesOption` takes over — and this test is what
   * announces that the day it happens.
   */
  test('the badge walk is complete, so an exact match is the whole test', () => {
    expect(schemaOptionTree('badge').capped).toBe(false)
  })

  test('refuses a value outside a closed option set, naming the values it accepts', () => {
    const errors = validatePreviewOptionPaths(
      app([preview({ type: 'badge', option: 'variant', value: 'outline' })])
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('"outline"')
    expect(errors[0]).toMatch(/status|contrast/)
  })

  test('accepts a value inside a closed option set, and defers a value read from a row', () => {
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'badge', option: 'variant', value: 'status' })])
      )
    ).toEqual([])
    expect(
      validatePreviewOptionPaths(
        app([preview({ type: 'badge', option: 'variant', value: '$record.value' })])
      )
    ).toEqual([])
  })
})
