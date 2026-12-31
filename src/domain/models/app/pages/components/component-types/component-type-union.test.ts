/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The component-type union, as a DECODER and as a derivation.
 *
 * Its siblings own the neighbouring contracts: `catalog.test.ts` pins which
 * types the design-system console catalogues, `component-xor-rules.test.ts`
 * the mutually-exclusive prop pairs, `retired-types.test.ts` the names that
 * must stay refused. This file pins what the union itself does — it admits a
 * declared `type`, refuses an undeclared one, and derives
 * `ENGINE_COMPONENT_TYPES` from `allComponents` minus the unstyleable set
 * rather than from a second hand-written list.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  ComponentTypeSchema,
  ENGINE_COMPONENT_TYPES,
  UNSTYLEABLE_COMPONENT_TYPES,
} from './component-type-union'

describe('ComponentTypeSchema', () => {
  test('should decode a declared type name', () => {
    // GIVEN: the union is over the TYPE LITERALS, not over the component
    // structs — it answers "is this a component type name?"
    // WHEN: a declared name is decoded
    const decoded = Schema.decodeSync(ComponentTypeSchema)('text')

    // THEN: it round-trips unchanged
    expect(decoded).toBe('text')
  })

  test('should refuse an undeclared type name', () => {
    // GIVEN: a name matching no arm of the union
    // WHEN / THEN: it is refused
    expect(() => Schema.decodeUnknownSync(ComponentTypeSchema)('hologram')).toThrow()
  })

  test('should admit the unstyleable types, which are components too', () => {
    // GIVEN: `UNSTYLEABLE_COMPONENT_TYPES` narrows who may RESTYLE a type,
    // never who may declare one
    // WHEN / THEN: every unstyleable name still decodes as a component type
    for (const unstyleable of UNSTYLEABLE_COMPONENT_TYPES) {
      expect(Schema.decodeSync(ComponentTypeSchema)(unstyleable)).toBe(unstyleable)
    }
  })
})

describe('ENGINE_COMPONENT_TYPES', () => {
  test('should exclude every unstyleable type', () => {
    // GIVEN: the restyleable list and the unstyleable one
    // WHEN / THEN: the two are disjoint — an operator cannot restyle a type
    // the engine draws with no `root` of its own
    for (const unstyleable of UNSTYLEABLE_COMPONENT_TYPES) {
      expect(ENGINE_COMPONENT_TYPES).not.toContain(unstyleable)
    }
  })

  test('should hold no duplicate', () => {
    // GIVEN: two entries of `allComponents` may share a fields record
    // WHEN / THEN: the derivation deduplicates, or a repeated literal would
    // collapse silently inside the design `Schema.Struct` keyed by this list
    expect(new Set(ENGINE_COMPONENT_TYPES).size).toBe(ENGINE_COMPONENT_TYPES.length)
  })

  test('should be non-empty and hold known engine types', () => {
    // GIVEN: a derivation that walks an AST and returns `[]` on a shape it
    // does not recognise — an empty result is the silent-failure mode
    // WHEN / THEN: the list is populated and carries ordinary drawn types
    expect(ENGINE_COMPONENT_TYPES.length).toBeGreaterThan(10)
    expect(ENGINE_COMPONENT_TYPES).toContain('text')
    expect(ENGINE_COMPONENT_TYPES).toContain('container')
  })
})

describe('the node key every branch inherits', () => {
  // Imported lazily through the consumers, which is how the union is reached
  // in production: a page component, a template and a nested child element.
  test('a page component, a template and a child element each accept a kebab-case key', async () => {
    const { ComponentSchema } = await import('../component')
    const { ComponentTemplateSchema } = await import('../../../components/component')
    const { ComponentChildElementSchema } = await import('../../../components/children')

    // GIVEN: one keyed node per consumer, a container with a keyed child
    const page = {
      type: 'container',
      key: 'hero',
      children: [{ type: 'button', key: 'hero-cta', children: ['Book a demo'] }],
    }
    const template = { name: 'stat-card', type: 'card', key: 'stat-card-root' }
    const child = { type: 'text', key: 'stat-label', content: 'Open tickets' }

    // THEN: each decodes with its key kept, at every depth
    expect(Schema.decodeSync(ComponentSchema)(page)).toMatchObject(page)
    expect(Schema.decodeSync(ComponentTemplateSchema)(template)).toMatchObject(template)
    expect(Schema.decodeSync(ComponentChildElementSchema)(child)).toMatchObject(child)
  })

  test('a key that is not kebab-case is refused, and a node without one still decodes', async () => {
    const { ComponentSchema } = await import('../component')
    expect(() =>
      Schema.decodeSync(ComponentSchema)({ type: 'text', key: 'Hero CTA', content: 'x' })
    ).toThrow()
    expect(Schema.decodeSync(ComponentSchema)({ type: 'text', content: 'x' })).toEqual({
      type: 'text',
      content: 'x',
    })
  })
})
