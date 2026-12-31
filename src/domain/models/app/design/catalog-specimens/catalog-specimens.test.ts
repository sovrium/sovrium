/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { ownNodeOf } from './catalog-specimen-axes'
import { catalogSpecimenComponent, catalogSpecimenRefusal } from './catalog-specimens'

describe('catalogSpecimenComponent', () => {
  test('draws a catalogued type inside a composing container', () => {
    // GIVEN: a type the console draws
    // WHEN: its catalogue specimen is read
    // THEN: the specimen is a container, and the type's own node sits inside it
    const specimen = catalogSpecimenComponent('button')
    expect((specimen as { type?: string } | undefined)?.type).toBe('container')
    expect(ownNodeOf(specimen, 'button')?.['type']).toBe('button')
  })

  test('refuses a type the console cannot draw, and says which kind of refusal', () => {
    // GIVEN: a type that can only search a table of yours
    // WHEN: its specimen and its refusal are read
    // THEN: no component is drawn and the refusal names its kind
    expect(catalogSpecimenComponent('record-picker')).toBeUndefined()
    expect(catalogSpecimenRefusal('record-picker')?.state).toBe('needs-data-source')
  })

  test('draws graph, matrix, map and tree from the platform fixture', () => {
    // GIVEN: the four types that read a graph, a place or a parent
    // WHEN: their specimens are read
    // THEN: each is drawn, none refused
    for (const type of ['graph', 'matrix', 'map', 'tree']) {
      expect(catalogSpecimenRefusal(type)).toBeUndefined()
      expect(ownNodeOf(catalogSpecimenComponent(type), type)?.['type']).toBe(type)
    }
  })
})

describe('the rating specimen', () => {
  test('draws the stars as an input rather than reporting the type', () => {
    // GIVEN: the rating type, which reads a record or writes inside a form
    // WHEN: its catalogue specimen is read
    // THEN: it is drawn, not refused, and draws the input reading
    expect(catalogSpecimenRefusal('rating')).toBeUndefined()
    const own = ownNodeOf(catalogSpecimenComponent('rating'), 'rating')
    expect(own?.['type']).toBe('rating')
    expect(own?.['readOnly']).toBe(false)
    expect(typeof own?.['field']).toBe('string')
  })
})
