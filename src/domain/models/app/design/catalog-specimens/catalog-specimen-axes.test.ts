/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { introspectType } from '@/domain/models/app/design/type-introspection'
import { catalogSpecimenInAxes } from './catalog-specimen-axes'
import { catalogSpecimenComponent } from './catalog-specimens'

/**
 * The introspection `button`'s two axes are lifted from.
 *
 * Passed whole rather than reduced to two field NAMES, because membership is
 * tested against each union's own members: a value from another type's rows is
 * refused rather than handed to a renderer that would ignore it.
 */
const buttonFields = introspectType('button')

/** Whatever the schema named the two axes — never assumed to be `variant`/`size`. */
const variantField = buttonFields.variant?.name ?? 'variant'
const sizeField = buttonFields.size?.name ?? 'size'

const propsOf = (component: unknown): Record<string, unknown> =>
  ((component as { props?: Record<string, unknown> } | undefined)?.props ?? {}) as Record<
    string,
    unknown
  >

describe('catalogSpecimenInAxes', () => {
  test('writes the axis onto the field the introspector LIFTED, never one named `variant`', () => {
    // The axis is a closed union wherever the schema put it. A type spelling it
    // otherwise would be handed a property it does not declare.
    const drawn = catalogSpecimenInAxes('button', { variant: 'destructive' }, buttonFields) as
      Record<string, unknown> | undefined
    expect(drawn?.[variantField]).toBe('destructive')
  })

  test('applies both axes at once — a matrix cell is one declaration', () => {
    const drawn = catalogSpecimenInAxes(
      'button',
      { variant: 'ghost', size: 'lg' },
      buttonFields
    ) as Record<string, unknown> | undefined
    expect(drawn?.[variantField]).toBe('ghost')
    expect(drawn?.[sizeField]).toBe('lg')
  })

  test('a RENDERED state merges the real attribute', () => {
    expect(
      propsOf(catalogSpecimenInAxes('button', { state: 'disabled' }, buttonFields))['disabled']
    ).toBe(true)
  })

  test('a DEPICTED state merges a paint, because a pseudo-class cannot be forced', () => {
    const style = propsOf(catalogSpecimenInAxes('button', { state: 'hover' }, buttonFields))[
      'style'
    ] as Record<string, string> | undefined
    expect(style?.['backgroundColor']).toBeDefined()
  })

  test('REFUSES a state the type’s category does not draw', () => {
    // The caller reports this in place rather than drawing a cell that silently
    // ignored what it was asked for.
    expect(catalogSpecimenInAxes('button', { state: 'readonly' }, buttonFields)).toBeUndefined()
  })

  test('leaves the specimen untouched when no axis is named', () => {
    // Without an axis the plain subject is drawn as the catalogue wrote it.
    expect(catalogSpecimenInAxes('button', {}, buttonFields)).toEqual(
      catalogSpecimenComponent('button') as never
    )
  })

  test('answers undefined for a type the catalogue does not draw', () => {
    expect(catalogSpecimenInAxes('form', { variant: 'x' }, {})).toBeUndefined()
    expect(catalogSpecimenInAxes('no-such-type', {}, {})).toBeUndefined()
  })

  test('REFUSES a member the axis does not declare', () => {
    // The whole point of testing membership rather than the field's existence:
    // a value taken from another type's rows would otherwise be written onto a
    // closed union that never had it, and the renderer would fall back to the
    // default — twenty-one cells of the same picture under twenty-one labels.
    expect(
      catalogSpecimenInAxes('button', { variant: 'no-such-variant' }, buttonFields)
    ).toBeUndefined()
    expect(catalogSpecimenInAxes('button', { size: 'enormous' }, buttonFields)).toBeUndefined()
  })

  test('REFUSES an axis on a type that declares none', () => {
    // `divider` has neither axis, so `{}` is the honest introspection for it.
    expect(catalogSpecimenInAxes('separator', { variant: 'destructive' }, {})).toBeUndefined()
  })

  test('UNWRAPS a composing specimen to the type’s own node', () => {
    // `button`'s catalogue specimen is a `container` of five buttons showing
    // five variants side by side. Patching the axis onto that root writes
    // `variant` onto a container, which declares no such field — so every cell
    // of a matrix would draw the same five buttons. This is the difference
    // between a matrix and twenty-one copies of one picture.
    const drawn = catalogSpecimenInAxes('button', { variant: 'ghost' }, buttonFields) as
      Record<string, unknown> | undefined
    expect(drawn?.['type']).toBe('button')
    expect((catalogSpecimenComponent('button') as { type?: string } | undefined)?.type).toBe(
      'container'
    )
    // AND the illustrative content survives the unwrap — a specimen stripped to
    // a bare `{ type, variant }` is the empty-box failure this catalogue exists
    // to prevent.
    expect(drawn?.['label']).toBeDefined()
  })
})
