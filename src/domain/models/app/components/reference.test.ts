/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { ComponentReferenceSchema } from '../pages/components/component'
import { ComponentReferenceNameSchema, ComponentVarsSchema } from './reference'

describe('ComponentReferenceNameSchema', () => {
  test('should accept kebab-case names', () => {
    // GIVEN: Valid kebab-case component reference names
    const names = ['icon-badge', 'section-header', 'call-to-action'] as const

    // WHEN: Schema validation is performed on each
    const results = names.map((name) => Schema.decodeSync(ComponentReferenceNameSchema)(name))

    // THEN: All names should be accepted
    expect(results).toEqual([...names])
  })

  test('should accept names starting with lowercase letter', () => {
    // GIVEN: Name starting with lowercase
    const name = 'button'

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentReferenceNameSchema)(name)

    // THEN: Name should be accepted
    expect(result).toBe('button')
  })

  test('should accept names with numbers', () => {
    // GIVEN: Names with numbers
    const names = ['component1', 'section-2', 'card-3']

    // WHEN: Schema validation is performed on each
    const results = names.map((name) => Schema.decodeSync(ComponentReferenceNameSchema)(name))

    // THEN: All names should be accepted
    expect(results).toEqual(names)
  })

  test('should reject names starting with uppercase', () => {
    // GIVEN: Name starting with uppercase
    const name = 'IconBadge'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected
    expect(() => Schema.decodeSync(ComponentReferenceNameSchema)(name)).toThrow()
  })

  test('should reject names with underscores', () => {
    // GIVEN: Name with underscores
    const name = 'icon_badge'

    // WHEN: Schema validation is performed
    // THEN: Name should be rejected (only hyphens allowed)
    expect(() => Schema.decodeSync(ComponentReferenceNameSchema)(name)).toThrow()
  })
})

describe('ComponentVarsSchema', () => {
  test('should accept string variables', () => {
    // GIVEN: Variables with string values
    const vars = {
      color: 'orange',
      icon: 'users',
      text: '6 à 15 personnes',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentVarsSchema)(vars)

    // THEN: All string variables should be accepted
    expect(result).toEqual(vars)
  })

  test('should accept number variables', () => {
    // GIVEN: Variables with number values
    const vars = {
      count: 10,
      size: 24,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentVarsSchema)(vars)

    // THEN: Number variables should be accepted
    expect(result).toEqual(vars)
  })

  test('should accept boolean variables', () => {
    // GIVEN: Variables with boolean values
    const vars = {
      enabled: true,
      visible: false,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentVarsSchema)(vars)

    // THEN: Boolean variables should be accepted
    expect(result).toEqual(vars)
  })

  test('should accept mixed variable types', () => {
    // GIVEN: Variables with mixed value types
    const vars = {
      color: 'red',
      count: 5,
      enabled: true,
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentVarsSchema)(vars)

    // THEN: All variable types should be accepted
    expect(result).toEqual(vars)
  })

  test('should accept empty vars object', () => {
    // GIVEN: Empty variables
    const vars = {}

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentVarsSchema)(vars)

    // THEN: Empty object should be accepted
    expect(result).toEqual({})
  })
})

describe('ComponentReferenceSchema', () => {
  test('should accept valid component reference', () => {
    // GIVEN: Valid component reference with $ref and vars
    const reference = {
      $ref: 'icon-badge',
      vars: {
        color: 'orange',
        icon: 'users',
        text: '6 à 15 personnes',
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentReferenceSchema)(reference)

    // THEN: Reference should be accepted
    if ('$ref' in result) {
      expect(result.$ref).toBe('icon-badge')
      expect(result.vars).toEqual({
        color: 'orange',
        icon: 'users',
        text: '6 à 15 personnes',
      })
    } else {
      throw new Error('Expected full component reference')
    }
  })

  test('should accept reference with mixed variable types', () => {
    // GIVEN: Reference with different variable types
    const reference = {
      $ref: 'section-header',
      vars: {
        titleColor: 'purple',
        count: 10,
        visible: true,
      },
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentReferenceSchema)(reference)

    // THEN: All variable types should be accepted
    if ('$ref' in result) {
      expect(result.vars?.titleColor).toBe('purple')
      expect(result.vars?.count).toBe(10)
      expect(result.vars?.visible).toBe(true)
    } else {
      throw new Error('Expected full component reference')
    }
  })

  test('should accept reference with empty vars', () => {
    // GIVEN: Reference with empty vars object
    const reference = {
      $ref: 'simple-component',
      vars: {},
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentReferenceSchema)(reference)

    // THEN: Reference with empty vars should be accepted
    if ('$ref' in result) {
      expect(result.$ref).toBe('simple-component')
      expect(result.vars).toEqual({})
    } else {
      throw new Error('Expected full component reference')
    }
  })

  test('should reject reference missing $ref', () => {
    // GIVEN: Reference without $ref property
    const reference = {
      vars: {
        color: 'red',
      },
    }

    // WHEN: Schema validation is performed
    // THEN: Reference should be rejected
    expect(() => Schema.decodeUnknownSync(ComponentReferenceSchema)(reference)).toThrow()
  })

  test('should accept a $ref placement that omits vars', () => {
    // GIVEN: A placement of a template that has no placeholders, with no vars key
    const reference = {
      $ref: 'icon-badge',
    }

    // WHEN: Schema validation is performed
    const result = Schema.decodeSync(ComponentReferenceSchema)(reference)

    // THEN: It decodes as the full $ref form, with no vars key
    expect(result).toEqual({ $ref: 'icon-badge' })
  })

  test('should still validate vars when a $ref placement provides them', () => {
    // GIVEN: A placement whose vars carries a value that is no JSON value a
    // template can take: neither a scalar, nor a list, nor an object
    const reference = {
      $ref: 'icon-badge',
      vars: { title: null },
    }

    // WHEN: Schema validation is performed
    // THEN: The optional key is still checked when present
    expect(() => Schema.decodeUnknownSync(ComponentReferenceSchema)(reference)).toThrow()
  })

  test('should not treat a vars-less $ref with an invalid name as valid', () => {
    // GIVEN: A vars-less placement whose name is not kebab-case
    const reference = {
      $ref: 'IconBadge',
    }

    // WHEN: Schema validation is performed
    // THEN: An absent vars does not loosen the name grammar
    expect(() => Schema.decodeSync(ComponentReferenceSchema)(reference)).toThrow()
  })
})

describe('ComponentReferenceSchema — children for the template slot', () => {
  const pageContent = [
    { type: 'text', element: 'h1', content: 'Invoices' },
    { component: 'invoice-summary' },
    'Billed this quarter',
  ]

  test('should accept children on every reference form', () => {
    // GIVEN: The four placement forms, each passing the page content for the slot
    const references = [
      { $ref: 'app-shell', children: pageContent },
      { $ref: 'app-shell', vars: { section: 'Billing' }, children: pageContent },
      { component: 'app-shell', children: pageContent },
      { component: 'app-shell', vars: { section: 'Billing' }, children: pageContent },
      { component: 'app-shell', variables: { user: { name: 'Ada' } }, children: pageContent },
    ]

    // WHEN: Each reference is decoded
    const decoded = references.map((reference) =>
      Schema.decodeSync(ComponentReferenceSchema)(reference)
    )

    // THEN: Every form keeps its children, members in order
    expect(decoded.map((reference) => reference.children)).toEqual(
      references.map(() => pageContent)
    )
  })

  test('should decode the slot members as page components, not as opaque values', () => {
    // GIVEN: A reference whose slot holds a component of an unknown type
    const reference = {
      component: 'app-shell',
      children: [{ type: 'not-a-component', content: 'x' }],
    }

    // WHEN: It is decoded
    // THEN: The member is refused like the same node written directly on a page
    expect(() => Schema.decodeSync(ComponentReferenceSchema)(reference)).toThrow()
  })

  test('should refuse a slot marker in place of the reference children', () => {
    // GIVEN: A reference that writes the template-side marker instead of components
    const reference = { component: 'app-shell', children: '$children' }

    // WHEN: It is decoded
    // THEN: `$children` marks a slot inside a template; a reference fills one with a list
    expect(() => Schema.decodeUnknownSync(ComponentReferenceSchema)(reference)).toThrow()
  })
})

describe('ComponentReferenceSchema — structured vars and named slots', () => {
  test('should accept a list and an object as var values, beside scalars', () => {
    // GIVEN: A grid placement passing its columns and its data source whole
    const reference = {
      component: 'console-grid',
      vars: {
        label: 'Users',
        pageSize: 25,
        dense: true,
        columns: [{ field: 'email', label: 'Email', sortable: true }],
        dataSource: { table: 'users' },
      },
    }

    // WHEN: It is decoded
    const result = Schema.decodeSync(ComponentReferenceSchema)(reference)

    // THEN: Every value is kept as written
    expect(result).toEqual(reference)
  })

  test('should accept named slots on every reference form', () => {
    // GIVEN: The shell placed in each form, its trail passed as a named slot
    const slots = { trail: [{ type: 'text', content: 'Invoices' }] }
    const references = [
      { $ref: 'console-shell', slots },
      { $ref: 'console-shell', vars: { section: 'Billing' }, slots },
      { component: 'console-shell', slots },
      { component: 'console-shell', vars: { section: 'Billing' }, slots },
      { component: 'console-shell', variables: { user: { name: 'Ada' } }, slots },
    ]

    // WHEN: Each is decoded
    const decoded = references.map((reference) =>
      Schema.decodeSync(ComponentReferenceSchema)(reference)
    )

    // THEN: Each keeps its slots, members in order
    expect(decoded.map((reference) => reference.slots)).toEqual(references.map(() => slots))
  })

  test('should decode a named slot member as a page component and refuse a malformed slot name', () => {
    // GIVEN: A slot holding a component of an unknown type, and a slot whose name is no token
    const unknownType = {
      component: 'console-shell',
      slots: { trail: [{ type: 'not-a-component' }] },
    }
    const badName = { component: 'console-shell', slots: { 'header-trail': [] } }

    // WHEN / THEN: Both are refused
    expect(() => Schema.decodeSync(ComponentReferenceSchema)(unknownType)).toThrow()
    expect(() => Schema.decodeSync(ComponentReferenceSchema)(badName)).toThrow()
  })
})

describe('the node key on a reference placement', () => {
  test('every placement form accepts a kebab-case key, so a moved placement can be matched', () => {
    // GIVEN: the four placement spellings, each carrying a key
    const placements = [
      { $ref: 'stat-card', vars: { label: 'Open tickets' }, key: 'kpi-open' },
      { component: 'stat-card', vars: { label: 'Resolved' }, key: 'kpi-resolved' },
      { component: 'stat-card', variables: { label: 'Backlog' }, key: 'kpi-backlog' },
      { component: 'app-footer', key: 'footer' },
    ]

    // THEN: each decodes with the key kept
    for (const placement of placements) {
      expect(Schema.decodeSync(ComponentReferenceSchema)(placement)).toMatchObject(placement)
    }
  })

  test('a placement key that is not kebab-case is refused', () => {
    expect(() =>
      Schema.decodeSync(ComponentReferenceSchema)({ $ref: 'stat-card', key: 'KPI_open' })
    ).toThrow()
  })
})
