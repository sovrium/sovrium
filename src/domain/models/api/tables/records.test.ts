/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  createRecordRequestSchema,
  updateRecordRequestSchema,
  batchCreateRecordsRequestSchema,
  batchUpdateRecordsRequestSchema,
  batchDeleteRecordsRequestSchema,
  upsertRecordsRequestSchema,
  markRecordReadResponseSchema,
  updateUserAccessRequestSchema,
  userAccessListResponseSchema,
  userAccessRecordSchema,
  listOutsideRecordsResponseSchema,
  outsideRecordSchema,
} from './records'

describe('createRecordRequestSchema', () => {
  describe('valid inputs', () => {
    test('validates empty fields object', () => {
      const input = { fields: {} }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({})
    })

    test('validates fields with string values', () => {
      const input = { fields: { name: 'John Doe', title: 'Developer' } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ name: 'John Doe', title: 'Developer' })
    })

    test('validates fields with number values', () => {
      const input = { fields: { age: 30, salary: 50_000.5 } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ age: 30, salary: 50_000.5 })
    })

    test('validates fields with boolean values', () => {
      const input = { fields: { active: true, verified: false } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ active: true, verified: false })
    })

    test('validates fields with null values', () => {
      const input = { fields: { optional: null } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ optional: null })
    })

    test('validates fields with array values', () => {
      const input = { fields: { tags: ['tag1', 'tag2'], numbers: [1, 2, 3] } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ tags: ['tag1', 'tag2'], numbers: [1, 2, 3] })
    })

    test('validates fields with object values', () => {
      const input = { fields: { metadata: { key: 'value', nested: { deep: true } } } }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({ metadata: { key: 'value', nested: { deep: true } } })
    })

    test('validates mixed field types', () => {
      const input = {
        fields: {
          name: 'John',
          age: 30,
          active: true,
          tags: ['a', 'b'],
          metadata: { key: 'value' },
          optional: null,
        },
      }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual(input.fields)
    })

    test('applies default empty object when fields is missing', () => {
      const input = {}
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({})
    })

    test('applies default empty object when fields is undefined', () => {
      const input = { fields: undefined }
      const result = decodeOrThrow(createRecordRequestSchema)(input)
      expect(result.fields).toEqual({})
    })
  })

  describe('invalid inputs', () => {
    test('rejects non-object input', () => {
      expect(() => decodeOrThrow(createRecordRequestSchema)('invalid')).toThrow()
      expect(() => decodeOrThrow(createRecordRequestSchema)(123)).toThrow()
      expect(() => decodeOrThrow(createRecordRequestSchema)(null)).toThrow()
    })

    test('rejects fields with invalid types', () => {
      const input = { fields: { key: Symbol('invalid') } }
      expect(() => decodeOrThrow(createRecordRequestSchema)(input)).toThrow()
    })
  })
})

describe('updateRecordRequestSchema', () => {
  test('validates nested format with fields property', () => {
    const input = { fields: { name: 'Updated Name', age: 31 } }
    const result = decodeOrThrow(updateRecordRequestSchema)(input)
    expect(result).toEqual({ fields: { name: 'Updated Name', age: 31 } })
  })

  test('applies default empty object when fields is missing', () => {
    const result = decodeOrThrow(updateRecordRequestSchema)({})
    expect(result).toEqual({ fields: {} })
  })

  test('keeps linkLists replace beside fields in the canonical body', () => {
    const input = { fields: { tags: ['1', '3'] }, linkLists: 'replace' }
    const result = decodeOrThrow(updateRecordRequestSchema)(input)
    expect(result).toEqual({ fields: { tags: ['1', '3'] }, linkLists: 'replace' })
  })

  test('lifts linkLists and updatedAt out of a flat body', () => {
    const input = { tags: ['1'], linkLists: 'replace', updatedAt: '2026-10-23T08:00:00.000Z' }
    const result = decodeOrThrow(updateRecordRequestSchema)(input)
    expect(result).toEqual({
      fields: { tags: ['1'] },
      linkLists: 'replace',
      updatedAt: '2026-10-23T08:00:00.000Z',
    })
  })

  test('lifts a flat updatedAt alone into an empty field map', () => {
    const result = decodeOrThrow(updateRecordRequestSchema)({ updatedAt: '2026-10-23T08:00:00Z' })
    expect(result).toEqual({ fields: {}, updatedAt: '2026-10-23T08:00:00Z' })
  })

  test('rejects a linkLists mode other than replace', () => {
    const input = { fields: { tags: ['1'] }, linkLists: 'append' }
    expect(() => decodeOrThrow(updateRecordRequestSchema)(input)).toThrow()
  })
})

describe('batchCreateRecordsRequestSchema', () => {
  describe('valid inputs', () => {
    test('validates single record with nested format', () => {
      const input = {
        records: [{ fields: { name: 'John' } }],
      }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(1)
      expect(result.records[0]).toEqual({ fields: { name: 'John' } })
    })

    test('validates exactly 100 records (maximum)', () => {
      const input = {
        records: Array.from({ length: 100 }, (_, i) => ({
          fields: { index: i },
        })),
      }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(100)
    })

    test('validates empty record object with default empty fields', () => {
      const input = {
        records: [{}],
      }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records[0]).toEqual({ fields: {} })
    })

    test('validates records with mixed field types', () => {
      const input = {
        records: [
          { fields: { name: 'John', age: 30 } },
          { fields: { active: true, tags: ['a', 'b'] } },
        ],
      }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(2)
    })

    test('wraps a flat record entry into the canonical fields envelope', () => {
      const input = { records: [{ name: 'Zinc anode 50g', stock: 65 }] }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records[0]).toEqual({ fields: { name: 'Zinc anode 50g', stock: 65 } })
    })

    test('accepts flat and canonical entries in the same batch', () => {
      const input = {
        records: [{ name: 'Zinc anode 50g' }, { fields: { name: 'Copper busbar 2m' } }],
      }
      const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)
      expect(result.records).toEqual([
        { fields: { name: 'Zinc anode 50g' } },
        { fields: { name: 'Copper busbar 2m' } },
      ])
    })
  })

  describe('invalid inputs', () => {
    test('rejects empty records array', () => {
      const input = { records: [] }
      expect(() => decodeOrThrow(batchCreateRecordsRequestSchema)(input)).toThrow(
        'At least one record is required'
      )
    })

    test('rejects more than 1000 records', () => {
      const input = {
        records: Array.from({ length: 1001 }, (_, i) => ({
          fields: { index: i },
        })),
      }
      expect(() => decodeOrThrow(batchCreateRecordsRequestSchema)(input)).toThrow(
        'Maximum 1000 records per batch'
      )
    })

    test('rejects non-array records', () => {
      const input = { records: 'invalid' }
      expect(() => decodeOrThrow(batchCreateRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects missing records field', () => {
      expect(() => decodeOrThrow(batchCreateRecordsRequestSchema)({})).toThrow()
    })
  })
})

describe('batchUpdateRecordsRequestSchema', () => {
  describe('valid inputs', () => {
    test('validates single record with id', () => {
      const input = {
        records: [{ id: 'rec123', fields: { name: 'Updated' } }],
      }
      const result = decodeOrThrow(batchUpdateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(1)
      expect(result.records[0]?.id).toBe('rec123')
      expect(result.records[0]?.fields).toEqual({ name: 'Updated' })
    })

    test('validates multiple records with ids', () => {
      const input = {
        records: [
          { id: 'rec123', fields: { name: 'John' } },
          { id: 'rec456', fields: { name: 'Jane' } },
        ],
      }
      const result = decodeOrThrow(batchUpdateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(2)
      expect(result.records[0]!.id).toBe('rec123')
      expect(result.records[1]!.id).toBe('rec456')
    })

    test('validates exactly 100 records (maximum)', () => {
      const input = {
        records: Array.from({ length: 100 }, (_, i) => ({
          id: `rec${i}`,
          fields: { index: i },
        })),
      }
      const result = decodeOrThrow(batchUpdateRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(100)
    })

    test('applies default empty fields when fields is missing', () => {
      const input = {
        records: [{ id: 'rec123' }],
      }
      const result = decodeOrThrow(batchUpdateRecordsRequestSchema)(input)
      expect(result.records[0]?.fields).toEqual({})
    })
  })

  describe('invalid inputs', () => {
    test('rejects empty records array', () => {
      const input = { records: [] }
      expect(() => decodeOrThrow(batchUpdateRecordsRequestSchema)(input)).toThrow(
        'At least one record is required'
      )
    })

    test('rejects more than 100 records', () => {
      const input = {
        records: Array.from({ length: 101 }, (_, i) => ({
          id: `rec${i}`,
          fields: { index: i },
        })),
      }
      expect(() => decodeOrThrow(batchUpdateRecordsRequestSchema)(input)).toThrow(
        'Maximum 100 records per batch'
      )
    })

    test('rejects record without id', () => {
      const input = {
        records: [{ fields: { name: 'No ID' } }],
      }
      expect(() => decodeOrThrow(batchUpdateRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects record with empty id', () => {
      const input = {
        records: [{ id: '', fields: { name: 'Empty ID' } }],
      }
      expect(() => decodeOrThrow(batchUpdateRecordsRequestSchema)(input)).toThrow(
        'Record ID is required'
      )
    })

    test('rejects missing records field', () => {
      expect(() => decodeOrThrow(batchUpdateRecordsRequestSchema)({})).toThrow()
    })
  })
})

describe('batchDeleteRecordsRequestSchema', () => {
  describe('valid inputs', () => {
    test('validates single id', () => {
      const input = { ids: ['rec123'] }
      const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)
      expect(result.ids).toEqual(['rec123'])
    })

    test('validates multiple ids', () => {
      const input = { ids: ['rec123', 'rec456', 'rec789'] }
      const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)
      expect(result.ids).toHaveLength(3)
    })

    test('validates exactly 100 ids (maximum)', () => {
      const input = {
        ids: Array.from({ length: 100 }, (_, i) => `rec${i}`),
      }
      const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)
      expect(result.ids).toHaveLength(100)
    })

    test('validates ids with various formats', () => {
      const input = {
        ids: ['rec_abc123', 'uuid-format', '12345', 'custom-id-format'],
      }
      const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)
      expect(result.ids).toEqual(input.ids)
    })
  })

  describe('invalid inputs', () => {
    test('rejects empty ids array', () => {
      const input = { ids: [] }
      expect(() => decodeOrThrow(batchDeleteRecordsRequestSchema)(input)).toThrow(
        'At least one ID is required'
      )
    })

    test('rejects more than 100 ids', () => {
      const input = {
        ids: Array.from({ length: 101 }, (_, i) => `rec${i}`),
      }
      expect(() => decodeOrThrow(batchDeleteRecordsRequestSchema)(input)).toThrow(
        'Maximum 100 IDs per batch'
      )
    })

    test('rejects empty string ids', () => {
      const input = { ids: ['rec123', '', 'rec456'] }
      expect(() => decodeOrThrow(batchDeleteRecordsRequestSchema)(input)).toThrow(
        'Record ID cannot be empty'
      )
    })

    test('accepts number ids and transforms to strings', () => {
      const input = { ids: [123, 456] }
      const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)
      expect(result.ids).toEqual(['123', '456'])
    })

    test('rejects non-array ids', () => {
      const input = { ids: 'invalid' }
      expect(() => decodeOrThrow(batchDeleteRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects missing ids field', () => {
      expect(() => decodeOrThrow(batchDeleteRecordsRequestSchema)({})).toThrow()
    })
  })
})

describe('upsertRecordsRequestSchema', () => {
  describe('valid inputs', () => {
    test('validates record with nested format', () => {
      const input = {
        records: [{ fields: { name: 'Updated' } }],
        fieldsToMergeOn: ['name'],
      }
      const result = decodeOrThrow(upsertRecordsRequestSchema)(input)
      expect(result.records[0]?.fields).toEqual({ name: 'Updated' })
    })

    test('validates multiple records with nested format', () => {
      const input = {
        records: [
          { fields: { name: 'Record 1' } },
          { fields: { name: 'Record 2' } },
          { fields: { name: 'Record 3' } },
        ],
        fieldsToMergeOn: ['name'],
        returnRecords: false,
      }
      const result = decodeOrThrow(upsertRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(3)
      expect(result.records[0]).toEqual({ fields: { name: 'Record 1' } })
      expect(result.records[1]).toEqual({ fields: { name: 'Record 2' } })
      expect(result.records[2]).toEqual({ fields: { name: 'Record 3' } })
    })

    test('validates exactly 100 records (maximum)', () => {
      const input = {
        records: Array.from({ length: 100 }, (_, i) => ({
          fields: { index: i },
        })),
        fieldsToMergeOn: ['index'],
        returnRecords: true,
      }
      const result = decodeOrThrow(upsertRecordsRequestSchema)(input)
      expect(result.records).toHaveLength(100)
    })

    test('applies default returnRecords when not provided', () => {
      const input = {
        records: [{ fields: { name: 'Test' } }],
        fieldsToMergeOn: ['name'],
      }
      const result = decodeOrThrow(upsertRecordsRequestSchema)(input)
      expect(result.returnRecords).toBe(false)
    })
  })

  describe('invalid inputs', () => {
    test('rejects empty records array', () => {
      const input = {
        records: [],
        fieldsToMergeOn: ['name'],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow(
        'At least one record is required'
      )
    })

    test('rejects more than 100 records', () => {
      const input = {
        records: Array.from({ length: 101 }, (_, i) => ({
          id: `rec${i}`,
          index: i,
        })),
        fieldsToMergeOn: ['index'],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow(
        'Maximum 100 records per batch'
      )
    })

    test('rejects non-array records', () => {
      const input = {
        records: 'invalid',
        fieldsToMergeOn: ['name'],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects missing records field', () => {
      const input = {
        fieldsToMergeOn: ['name'],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects missing fieldsToMergeOn field', () => {
      const input = {
        records: [{ name: 'Test' }],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow()
    })

    test('rejects empty fieldsToMergeOn array', () => {
      const input = {
        records: [{ name: 'Test' }],
        fieldsToMergeOn: [],
      }
      expect(() => decodeOrThrow(upsertRecordsRequestSchema)(input)).toThrow(
        'At least one merge field is required'
      )
    })
  })
})

describe('schema type inference', () => {
  test('CreateRecordRequest type matches schema output', () => {
    const input = { fields: { name: 'Test' } }
    const result = decodeOrThrow(createRecordRequestSchema)(input)

    // Type assertion to verify type compatibility
    const typed: typeof result = {
      fields: { name: 'Test' },
    }
    expect(typed).toEqual(result)
  })

  test('UpdateRecordRequest type matches schema output', () => {
    const input = { fields: { name: 'Updated' } }
    const result = decodeOrThrow(updateRecordRequestSchema)(input)

    const typed: typeof result = {
      fields: { name: 'Updated' },
    }
    expect(typed).toEqual(result)
  })

  test('BatchCreateRecordsRequest type matches schema output', () => {
    const input = { records: [{ fields: { name: 'Test' } }] }
    const result = decodeOrThrow(batchCreateRecordsRequestSchema)(input)

    const typed: typeof result = {
      records: [{ fields: { name: 'Test' } }],
      returnRecords: false,
    }
    expect(typed).toEqual(result)
  })

  test('BatchUpdateRecordsRequest type matches schema output', () => {
    const input = { records: [{ id: 'rec123', fields: { name: 'Test' } }] }
    const result = decodeOrThrow(batchUpdateRecordsRequestSchema)(input)

    const typed: typeof result = {
      records: [{ id: 'rec123', fields: { name: 'Test' } }],
      returnRecords: false,
    }
    expect(typed).toEqual(result)
  })

  test('BatchDeleteRecordsRequest type matches schema output', () => {
    const input = { ids: ['rec123', 'rec456'] }
    const result = decodeOrThrow(batchDeleteRecordsRequestSchema)(input)

    const typed: typeof result = {
      ids: ['rec123', 'rec456'],
    }
    expect(typed).toEqual(result)
  })

  test('UpsertRecordsRequest type matches schema output', () => {
    const input = {
      records: [{ fields: { name: 'Update' } }, { fields: { name: 'Create' } }],
      fieldsToMergeOn: ['name'],
      returnRecords: true,
    }
    const result = decodeOrThrow(upsertRecordsRequestSchema)(input)

    const typed: typeof result = {
      records: [{ fields: { name: 'Update' } }, { fields: { name: 'Create' } }],
      fieldsToMergeOn: ['name'],
      returnRecords: true,
    }
    expect(typed).toEqual(result)
  })
})

const grant = {
  id: '3f6c1e2a-7d4b-4a8e-9c1f-2b5d6e7f8a9b',
  fields: {
    user_id: 'u-nadia',
    table_slug: 'projects',
    record_ids: ['9407d5af41bc9659662579eb33bbe1e4'],
    role: 'client',
    created_at: '2026-10-14T09:30:00.000Z',
    created_by: 'u-margot',
  },
}

describe('userAccessRecordSchema', () => {
  test('accepts a grant in the record envelope', () => {
    expect(decodeOrThrow(userAccessRecordSchema)(grant)).toEqual(grant)
  })

  test('accepts a grant with no recorded author', () => {
    const { created_by: _author, ...fields } = grant.fields
    expect(decodeOrThrow(userAccessRecordSchema)({ ...grant, fields }).fields.created_by).toBe(
      undefined
    )
  })

  test('rejects a grant naming no record', () => {
    expect(() =>
      decodeOrThrow(userAccessRecordSchema)({
        ...grant,
        fields: { ...grant.fields, record_ids: [] },
      })
    ).toThrow()
  })
})

const listedGrant = {
  ...grant,
  fields: {
    ...grant.fields,
    user_email: 'nadia.client@quaysidegroup.example',
    user_name: 'Nadia Benali',
    record_labels: ['Harbour refit'],
  },
}

describe('userAccessListResponseSchema', () => {
  test('accepts a list of grants, each with its account and record labels', () => {
    const { records } = decodeOrThrow(userAccessListResponseSchema)({ records: [listedGrant] })
    expect(records).toHaveLength(1)
    expect(records[0]?.fields).toMatchObject({
      user_email: 'nadia.client@quaysidegroup.example',
      user_name: 'Nadia Benali',
      record_labels: ['Harbour refit'],
    })
  })

  test('accepts a listed grant whose account no longer exists', () => {
    const { user_email: _email, user_name: _name, ...fields } = listedGrant.fields
    const { records } = decodeOrThrow(userAccessListResponseSchema)({
      records: [{ ...listedGrant, fields }],
    })
    expect(records[0]?.fields.user_email).toBe(undefined)
  })

  test('rejects a listed grant that carries no record labels', () => {
    expect(() => decodeOrThrow(userAccessListResponseSchema)({ records: [grant] })).toThrow()
  })
})

describe('updateUserAccessRequestSchema', () => {
  test('accepts a change of records, of role, or of both', () => {
    const decode = decodeOrThrow(updateUserAccessRequestSchema)
    expect(decode({ fields: { record_ids: ['p2'] } }).fields.record_ids).toEqual(['p2'])
    expect(decode({ fields: { role: 'engineer' } }).fields.role).toBe('engineer')
    expect(decode({ fields: { record_ids: ['p1', 'p2'], role: 'client' } }).fields).toEqual({
      record_ids: ['p1', 'p2'],
      role: 'client',
    })
  })

  test('rejects an empty record list and an empty role', () => {
    const decode = decodeOrThrow(updateUserAccessRequestSchema)
    expect(() => decode({ fields: { record_ids: [] } })).toThrow()
    expect(() => decode({ fields: { role: '' } })).toThrow()
  })
})

describe('markRecordReadResponseSchema', () => {
  test('accepts each count of the parent after the move', () => {
    const decoded = decodeOrThrow(markRecordReadResponseSchema)({
      recordId: '7',
      counts: { unreadCount: 0 },
    })
    expect(decoded.counts['unreadCount']).toBe(0)
  })

  test('refuses a negative count', () => {
    expect(() =>
      decodeOrThrow(markRecordReadResponseSchema)({ recordId: '7', counts: { unreadCount: -2 } })
    ).toThrow()
  })

  test('carries the caller unread value on a table that tracks reading', () => {
    const decoded = decodeOrThrow(markRecordReadResponseSchema)({
      recordId: '12',
      counts: {},
      unread: true,
    })
    expect(decoded.unread).toBe(true)
  })

  test('leaves the unread value out on a table that does not track reading', () => {
    const decoded = decodeOrThrow(markRecordReadResponseSchema)({ recordId: '7', counts: {} })
    expect(decoded.unread).toBeUndefined()
  })

  test('refuses an unread value that is not a boolean', () => {
    expect(() =>
      decodeOrThrow(markRecordReadResponseSchema)({ recordId: '7', counts: {}, unread: 'no' })
    ).toThrow()
  })
})

const page = {
  page: 1,
  limit: 100,
  offset: 0,
  total: 3,
  totalPages: 1,
  hasNextPage: false,
  hasPreviousPage: false,
}

describe('outsideRecordSchema', () => {
  test('takes a row with its key as text and no stamps', () => {
    const record = decodeOrThrow(outsideRecordSchema)({
      id: '9007199254740993',
      fields: { company: 'Atelier Lefort', credit_limit: '2500.00', tier: 'standard' },
    })
    expect(record.id).toBe('9007199254740993')
    expect(record.fields['credit_limit']).toBe('2500.00')
  })

  test('refuses a row without its key', () => {
    expect(() =>
      decodeOrThrow(outsideRecordSchema)({ fields: { company: 'Atelier Lefort' } })
    ).toThrow()
  })
})

describe('listOutsideRecordsResponseSchema', () => {
  test('takes the page an outside table answers, with no search applied', () => {
    const answer = decodeOrThrow(listOutsideRecordsResponseSchema)({
      records: [
        { id: '1', fields: { company: 'Scierie du Hainaut' } },
        { id: '3', fields: { company: 'Atelier Lefort' } },
      ],
      pagination: page,
      appliedQuery: null,
    })
    expect(answer.records.map((record) => record.id)).toEqual(['1', '3'])
  })

  test('refuses a page larger than the records API serves', () => {
    expect(() =>
      decodeOrThrow(listOutsideRecordsResponseSchema)({
        records: [],
        pagination: { ...page, limit: 1000 },
        appliedQuery: null,
      })
    ).toThrow()
  })
})
