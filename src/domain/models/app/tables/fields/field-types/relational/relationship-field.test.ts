/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { omitUndefinedKeys } from '@/domain/kernel/config-parsing/undefined-keys'
import { RelationshipFieldSchema } from './relationship-field'

describe('RelationshipFieldSchema', () => {
  describe('valid values', () => {
    test('should accept valid relationship field', () => {
      // Given: A valid input
      const field = {
        id: 1,
        name: 'author',
        type: 'relationship' as const,
        relatedTable: 'users',
        relationType: 'many-to-one',

        // When: The value is validated against the schema
        // Then: Validation succeeds and the value is accepted
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept relationship field with reciprocalField', () => {
      // Given: A valid input with reciprocalField for bidirectional relationships
      const field = {
        id: 1,
        name: 'tasks',
        type: 'relationship' as const,
        relatedTable: 'tasks',
        relationType: 'one-to-many',
        reciprocalField: 'project',
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept relationship field with allowMultiple', () => {
      // Given: A valid input with allowMultiple for single-link constraint
      const field = {
        id: 1,
        name: 'assignee',
        type: 'relationship' as const,
        relatedTable: 'users',
        relationType: 'many-to-one',
        allowMultiple: false,
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept relationship field with allowCreate', () => {
      // Given: A picker allowed to create the missing related record inline
      const field = {
        id: 1,
        name: 'company',
        type: 'relationship' as const,
        relatedTable: 'companies',
        relationType: 'many-to-one',
        displayField: 'name',
        allowCreate: true,
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should accept relationship field with maxLinked', () => {
      // Given: A multi-valued picker capped at five linked records
      const field = {
        id: 1,
        name: 'tags',
        type: 'relationship' as const,
        relatedTable: 'tags',
        relationType: 'many-to-many',
        reciprocalField: 'posts',
        allowMultiple: true,
        maxLinked: 5,
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })

    test('should default allowCreate and maxLinked to absent rather than to a value', () => {
      // Given: A field declaring neither. Both are optional, and their absence
      // is the contract: no inline create, no cap. A decoded default would
      // publish a value an author never wrote.
      const field = {
        id: 1,
        name: 'company',
        type: 'relationship' as const,
        relatedTable: 'companies',
        relationType: 'many-to-one',
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).not.toHaveProperty('allowCreate')
      expect(result).not.toHaveProperty('maxLinked')
    })

    test('should accept relationship field with all optional properties', () => {
      // Given: A valid input with all optional properties
      const field = {
        id: 1,
        name: 'project',
        type: 'relationship' as const,
        relatedTable: 'projects',
        relationType: 'many-to-one',
        displayField: 'name',
        onDelete: 'cascade',
        onUpdate: 'cascade',
        reciprocalField: 'tasks',
        allowMultiple: true,
        required: true,
        unique: false,
      }

      const result = Schema.decodeSync(RelationshipFieldSchema)(field)
      expect(result).toEqual(field)
    })
  })

  describe('invalid values', () => {
    test('should reject field without relatedTable', () => {
      // Given: An invalid input
      const field = {
        id: 1,
        name: 'author',
        type: 'relationship' as const,
        relationType: 'many-to-one',

        // When: The value is validated against the schema
        // Then: Validation should throw an error
      }

      expect(() => {
        // @ts-expect-error - Testing missing required property: relatedTable
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })

    test('should reject field with empty reciprocalField', () => {
      // Given: An invalid input with empty reciprocalField
      const field = {
        id: 1,
        name: 'tasks',
        type: 'relationship' as const,
        relatedTable: 'tasks',
        relationType: 'one-to-many',
        reciprocalField: '',
      }

      expect(() => {
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })
    test('should reject maxLinked of zero', () => {
      // Given: A cap of zero, which would say "may link to nothing" — a claim
      // omitting the field already makes, and one no picker can honour.
      const field = {
        id: 1,
        name: 'tags',
        type: 'relationship' as const,
        relatedTable: 'tags',
        relationType: 'many-to-many',
        allowMultiple: true,
        maxLinked: 0,
      }

      expect(() => {
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })

    test('should reject a negative maxLinked', () => {
      const field = {
        id: 1,
        name: 'tags',
        type: 'relationship' as const,
        relatedTable: 'tags',
        relationType: 'many-to-many',
        allowMultiple: true,
        maxLinked: -3,
      }

      expect(() => {
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })

    test('should reject a fractional maxLinked', () => {
      // Given: A cap of 2.5 records, which has no meaning against a count
      const field = {
        id: 1,
        name: 'tags',
        type: 'relationship' as const,
        relatedTable: 'tags',
        relationType: 'many-to-many',
        allowMultiple: true,
        maxLinked: 2.5,
      }

      expect(() => {
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })

    test('should reject a non-boolean allowCreate', () => {
      const field = {
        id: 1,
        name: 'company',
        type: 'relationship' as const,
        relatedTable: 'companies',
        relationType: 'many-to-one',
        allowCreate: 'yes',
      }

      expect(() => {
        // @ts-expect-error - Testing a non-boolean allowCreate
        Schema.decodeSync(RelationshipFieldSchema)(field)
      }).toThrow()
    })
  })

  describe('readState', () => {
    const channel = {
      id: 3,
      name: 'channel',
      type: 'relationship' as const,
      relatedTable: 'channels',
      relationType: 'many-to-one',
    }

    test('should accept readState: true, the parent counting under unreadCount', () => {
      const field = Schema.decodeSync(RelationshipFieldSchema)({
        ...channel,
        readState: true,
      })
      expect(field.readState).toBe(true)
    })

    test('should accept readState with a count name', () => {
      const field = Schema.decodeSync(RelationshipFieldSchema)({
        ...channel,
        readState: { as: 'unreadMessages' },
      })
      expect(field.readState).toEqual({ as: 'unreadMessages' })
    })

    test('should leave readState absent by default', () => {
      expect(Schema.decodeSync(RelationshipFieldSchema)(channel).readState).toBeUndefined()
    })

    test('should refuse a count name that cannot be a key of the parent row', () => {
      expect(() =>
        Schema.decodeSync(RelationshipFieldSchema)({
          ...channel,
          readState: { as: 'unread messages' },
        })
      ).toThrow(/readState.as/)
      expect(() =>
        Schema.decodeUnknownSync(RelationshipFieldSchema)({ ...channel, readState: {} })
      ).toThrow()
      expect(() =>
        Schema.decodeUnknownSync(RelationshipFieldSchema)({ ...channel, readState: 'yes' })
      ).toThrow()
    })
  })
})

describe('RelationshipFieldSchema maxPerTarget', () => {
  const registrationEvent = {
    id: 2,
    name: 'event',
    type: 'relationship' as const,
    relatedTable: 'events',
  }

  test('should accept a fixed limit per related record', () => {
    const result = Schema.decodeSync(RelationshipFieldSchema)({
      ...registrationEvent,
      maxPerTarget: 10,
    })
    expect(result.maxPerTarget).toBe(10)
  })

  test('should accept a limit read from a field of the related record', () => {
    const result = Schema.decodeSync(RelationshipFieldSchema)({
      ...registrationEvent,
      maxPerTarget: { field: 'capacity' },
    })
    expect(result.maxPerTarget).toEqual({ field: 'capacity' })
  })

  test('should leave maxPerTarget absent when it is not declared', () => {
    const result = Schema.decodeSync(RelationshipFieldSchema)(registrationEvent)
    expect(result).not.toHaveProperty('maxPerTarget')
  })

  test('should reject a limit of zero, a fraction and an empty field reference', () => {
    const decode = Schema.decodeUnknownSync(RelationshipFieldSchema)
    expect(() => decode({ ...registrationEvent, maxPerTarget: 0 })).toThrow()
    expect(() => decode({ ...registrationEvent, maxPerTarget: 2.5 })).toThrow()
    expect(() => decode({ ...registrationEvent, maxPerTarget: { field: '' } })).toThrow()
    expect(() => decode({ ...registrationEvent, maxPerTarget: 'capacity' })).toThrow()
  })
})

describe('RelationshipFieldSchema narrowToReadable', () => {
  const orderSuppliers = {
    id: 2,
    name: 'suppliers',
    type: 'relationship' as const,
    relatedTable: 'suppliers',
    relationType: 'many-to-many',
  }

  test('should accept the opt-in on a link to many records', () => {
    const result = Schema.decodeSync(RelationshipFieldSchema)({
      ...orderSuppliers,
      narrowToReadable: true,
    })
    expect(result.narrowToReadable).toBe(true)
  })

  test('should leave narrowToReadable absent when it is not declared', () => {
    const result = Schema.decodeSync(RelationshipFieldSchema)(orderSuppliers)
    expect(result).not.toHaveProperty('narrowToReadable')
  })

  test('should reject a value that is not a boolean', () => {
    const decode = Schema.decodeUnknownSync(RelationshipFieldSchema)
    expect(() => decode({ ...orderSuppliers, narrowToReadable: 'yes' })).toThrow()
    expect(() => decode({ ...orderSuppliers, narrowToReadable: 1 })).toThrow()
  })
})

// A key holding `undefined` in a TypeScript config means "not written", so it
// gets the default. The config pipeline removes such keys before decoding
// (`omitUndefinedKeys`, called by `decodeAppConfigObject`); the schema alone
// refuses a present `undefined`, under Effect 4.1 and 4.2 alike. The last case
// pins that, so a change of either half is seen here first.
describe('RelationshipFieldSchema — the relationType default', () => {
  const decode = Schema.decodeUnknownSync(RelationshipFieldSchema)
  const base = { id: 1, name: 'author', type: 'relationship', relatedTable: 'users' }

  test('an omitted relationType decodes to many-to-one', () => {
    expect(decode(base).relationType).toBe('many-to-one')
  })

  test('an explicit relationType is kept', () => {
    expect(decode({ ...base, relationType: 'one-to-many' }).relationType).toBe('one-to-many')
  })

  test('a relationType set to undefined is read as omitted and decodes to many-to-one', () => {
    expect(decode(omitUndefinedKeys({ ...base, relationType: undefined })).relationType).toBe(
      'many-to-one'
    )
  })

  test('the bare schema refuses a present undefined, which the pipeline removes first', () => {
    expect(() => decode({ ...base, relationType: undefined })).toThrow()
  })
})
