/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import {
  ComponentChildElementSchema,
  ComponentChildrenSchema,
  ComponentSlotSchema,
} from './children'

describe('ComponentChildElementSchema', () => {
  test('should accept element with only type', () => {
    // GIVEN: Minimal child element (only type required)
    const element = {
      type: 'container',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildElementSchema)(element)

    // THEN: Element should be accepted
    expect(result.type).toBe('container')
  })

  test('should accept element with type and props', () => {
    // GIVEN: Element with props
    const element = {
      type: 'icon',
      props: {
        name: '$icon',
        color: '$color',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildElementSchema)(element)

    // THEN: Element with props should be accepted
    expect(result.type).toBe('icon')
    expect(result.props).toEqual({
      name: '$icon',
      color: '$color',
    })
  })

  test('should accept element with type and content', () => {
    // GIVEN: Element with text content
    const element = {
      type: 'text',
      content: '$label',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildElementSchema)(element)

    // THEN: Element with content should be accepted
    expect(result.type).toBe('text')
    expect(result.content).toBe('$label')
  })

  test('should accept element with nested children', () => {
    // GIVEN: Element with children array
    const element = {
      type: 'container',
      props: { className: 'wrapper' },
      children: [
        {
          type: 'icon',
          props: { name: 'star' },
        },
        {
          type: 'text',
          content: 'Hello',
        },
      ],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildElementSchema)(element)

    // THEN: Element with children should be accepted
    expect(result.type).toBe('container')
    expect(result.children).toHaveLength(2)
    expect(result.children?.[0]?.type).toBe('icon')
    expect(result.children?.[1]?.type).toBe('text')
  })

  test('should reject element without type', () => {
    // GIVEN: Element missing required type property
    const element = {
      content: 'text',
    }

    // WHEN: Schema validation is performed
    // THEN: Element should be rejected
    expect(() => Schema.decodeSync(ComponentChildElementSchema)(element)).toThrow()
  })

  test('should reject element with unknown type', () => {
    // GIVEN: Element with a type not in the ComponentTypeSchema literal union
    const element = {
      type: 'nonexistent-widget',
    }

    // WHEN: Schema validation is performed
    // THEN: Element should be rejected (strict type enforcement)
    expect(() => Schema.decodeSync(ComponentChildElementSchema)(element)).toThrow()
  })

  test('should accept child element with data-bound properties', () => {
    // GIVEN: A child element with data-table properties
    const element = {
      type: 'table',
      dataSource: { table: 'users' },
      columns: [{ field: 'name', label: 'Name' }],
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildElementSchema)(element)

    // THEN: Element with data-bound properties should be accepted
    expect(result.type).toBe('table')
    expect(result.dataSource).toEqual({ table: 'users' })
    expect(result.columns).toHaveLength(1)
  })
})

describe('ComponentChildrenSchema', () => {
  test('should accept array of child elements', () => {
    // GIVEN: Array of child elements
    const children = [
      {
        type: 'icon',
        props: {
          name: '$icon',
          color: '$color',
        },
      },
      {
        type: 'text',
        content: '$label',
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: Children array should be accepted
    expect(result).toHaveLength(2)
    expect((result[0] as { type: string }).type).toBe('icon')
    expect((result[1] as { type: string }).type).toBe('text')
  })

  test('should accept deeply nested children', () => {
    // GIVEN: Deeply nested child structure
    const children = [
      {
        type: 'container',
        props: { className: 'outer' },
        children: [
          {
            type: 'container',
            props: { className: 'middle' },
            children: [
              {
                type: 'text',
                content: 'Nested',
              },
            ],
          },
        ],
      },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: Deeply nested structure should be accepted
    expect(result).toHaveLength(1)
    expect((result[0] as { type: string }).type).toBe('container')
    expect((result[0] as { children: readonly unknown[] }).children).toHaveLength(1)
  })

  test('should accept empty children array', () => {
    // GIVEN: Empty children array
    const children: unknown[] = []

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: Empty array should be accepted
    expect(result).toEqual([])
  })

  test('should accept children with various component types', () => {
    // GIVEN: Children with different types
    const children = [
      { type: 'button' },
      { type: 'input' },
      { type: 'text', element: 'span' },
      { type: 'container' },
    ]

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: All component types should be accepted
    expect(result).toHaveLength(4)
    expect(result.map((c) => (c as { type: string }).type)).toEqual([
      'button',
      'input',
      'text',
      'container',
    ] as const)
  })
})

describe('ComponentSlotSchema', () => {
  test('should accept the $children marker', () => {
    // GIVEN: The slot marker as a template author writes it
    const marker = '$children'

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentSlotSchema)(marker)

    // THEN: It is kept verbatim
    expect(result).toBe('$children')
  })

  test('should accept a named slot marker', () => {
    // GIVEN: The header trail of a shell, as its template marks it
    const marker = '$slots.trail'

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentSlotSchema)(marker)

    // THEN: It is kept verbatim
    expect(result).toBe('$slots.trail')
  })

  test('should refuse a named slot marker with no name or a name that is not one token', () => {
    // GIVEN: Malformed named slots
    for (const value of ['$slots.', '$slots', '$slots.header-trail', '$slots.a.b']) {
      // WHEN / THEN: Each is refused
      expect(() => Schema.decodeSync(ComponentSlotSchema)(value), value).toThrow()
    }
  })

  test('should refuse any other $-string in the slot position', () => {
    // GIVEN: A misspelling and a variable placeholder
    const values = ['$child', '$content']

    // WHEN / THEN: Neither is a slot — `children` is a list or exactly `$children`
    for (const value of values) {
      expect(() => Schema.decodeSync(ComponentSlotSchema)(value)).toThrow()
    }
  })

  test('should accept a nested template node whose children are the slot', () => {
    // GIVEN: The `main` region of a shell, holding the slot
    const main = { type: 'container', element: 'main', children: '$children' }

    // WHEN: It is decoded as a template child
    const result = Schema.decodeSync(ComponentChildElementSchema)(main)

    // THEN: The marker survives in place of a children list
    expect(result.children).toBe('$children')
  })

  test('should accept the slot at any depth of a template tree', () => {
    // GIVEN: A slot three levels down
    const children = [
      {
        type: 'flex',
        children: [{ type: 'container', children: [{ type: 'card', children: '$children' }] }],
      },
    ]

    // WHEN: The list is decoded
    const result = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: The deep marker is kept
    expect(result).toEqual(children)
  })
})

describe('ComponentChildrenSchema template placements', () => {
  test('should accept a placement of another template by name, in its component and $ref forms', () => {
    // GIVEN: a nav strip built from two placements of a nav-item template
    const children = [
      { component: 'nav-item', vars: { href: '/a', label: 'Alpha' } },
      { $ref: 'nav-item', vars: { href: '/b', label: 'Beta' } },
    ]

    // WHEN: the template's children are decoded
    const decoded = Schema.decodeSync(ComponentChildrenSchema)(children)

    // THEN: both placements are kept as written
    expect(decoded).toEqual(children)
  })

  test("should accept a placement nested under a component, whose vars read the outer template's own", () => {
    // GIVEN: an outer template passing its `$title` down to an inner placement
    const element = {
      type: 'container',
      element: 'nav',
      children: [{ component: 'nav-item', vars: { href: '/a', label: '$title' } }],
    }

    // WHEN / THEN: the element decodes with the placement in place
    const decoded = Schema.decodeSync(ComponentChildElementSchema)(element)
    expect(decoded.children).toEqual(element.children)
  })

  test('should refuse a placement whose template name is not kebab-case', () => {
    // GIVEN / WHEN / THEN: a PascalCase name is refused, as on a page
    expect(() =>
      Schema.decodeSync(ComponentChildrenSchema)([{ component: 'NavItem', vars: {} }])
    ).toThrow()
  })
})
