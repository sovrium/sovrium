/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  baseFieldSchema,
  fieldValueSchema,
  formattedFieldValueSchema,
  tableSchema,
  tableSummarySchema,
  recordSchema,
  listTablesResponseSchema,
  getTableResponseSchema,
  listRecordsResponseSchema,
  getRecordResponseSchema,
  batchCreateRecordsResponseSchema,
  batchDeleteRecordsResponseSchema,
  batchRestoreRecordsResponseSchema,
  getTablePermissionsResponseSchema,
  getViewResponseSchema,
  getViewRecordsResponseSchema,
  emptyListRecordsResponseSchema,
  emptyViewRecordsResponseSchema,
  tableRetentionResponseSchema,
  unchangedRecordResponseSchema,
  updateRecordResponseSchema,
} from './tables'

const validTimestamps = {
  createdAt: '2025-01-15T10:30:00Z',
  updatedAt: '2025-01-15T11:00:00Z',
}

describe('fieldValueSchema', () => {
  test('accepts string values', () => {
    expect(decodeOrThrow(fieldValueSchema)('hello')).toBe('hello')
  })

  test('accepts number values', () => {
    expect(decodeOrThrow(fieldValueSchema)(42)).toBe(42)
  })

  test('accepts boolean values', () => {
    expect(decodeOrThrow(fieldValueSchema)(true)).toBe(true)
  })

  test('accepts null', () => {
    expect(decodeOrThrow(fieldValueSchema)(null)).toBeNull()
  })

  test('accepts arrays', () => {
    const result = decodeOrThrow(fieldValueSchema)([1, 'two', true])
    expect(result).toEqual([1, 'two', true])
  })

  test('accepts objects', () => {
    const result = decodeOrThrow(fieldValueSchema)({ key: 'value' })
    expect(result).toEqual({ key: 'value' })
  })

  test('rejects undefined', () => {
    expect(() => decodeOrThrow(fieldValueSchema)(undefined)).toThrow()
  })
})

describe('formattedFieldValueSchema', () => {
  test('accepts raw field values', () => {
    expect(decodeOrThrow(formattedFieldValueSchema)('text')).toBe('text')
    expect(decodeOrThrow(formattedFieldValueSchema)(42)).toBe(42)
  })

  test('accepts formatted value with displayValue', () => {
    const input = { value: 1000, displayValue: '$1,000.00' }
    const result = decodeOrThrow(formattedFieldValueSchema)(input)
    expect(result).toEqual(input)
  })

  test('accepts formatted value without displayValue', () => {
    const input = { value: 42 }
    const result = decodeOrThrow(formattedFieldValueSchema)(input)
    expect(result).toEqual({ value: 42 })
  })
})

describe('baseFieldSchema', () => {
  test('validates field with required properties', () => {
    const input = { id: 'field_1', name: 'Name', type: 'text' }
    const result = decodeOrThrow(baseFieldSchema)(input)
    expect(result.id).toBe('field_1')
    expect(result.type).toBe('text')
  })

  test('validates field with all optional properties', () => {
    const input = {
      id: 'field_1',
      name: 'Email',
      type: 'email',
      required: true,
      unique: true,
      description: 'User email',
    }
    const result = decodeOrThrow(baseFieldSchema)(input)
    expect(result.required).toBe(true)
    expect(result.description).toBe('User email')
  })

  test('rejects missing required properties', () => {
    expect(() => decodeOrThrow(baseFieldSchema)({ id: 'field_1' })).toThrow()
  })
})

describe('tableSchema', () => {
  test('validates complete table', () => {
    const input = {
      id: 'tbl_1',
      name: 'Users',
      fields: [{ id: 'f1', name: 'Name', type: 'text' }],
      views: [],
      ...validTimestamps,
    }
    const result = decodeOrThrow(tableSchema)(input)
    expect(result.name).toBe('Users')
    expect(result.fields).toHaveLength(1)
  })

  test('validates table with optional fields', () => {
    const input = {
      id: 'tbl_1',
      name: 'Users',
      description: 'User table',
      fields: [],
      primaryKey: 'id',
      views: [],
      ...validTimestamps,
    }
    const result = decodeOrThrow(tableSchema)(input)
    expect(result.description).toBe('User table')
    expect(result.primaryKey).toBe('id')
  })
})

describe('tableSummarySchema', () => {
  test('validates table summary', () => {
    const input = {
      id: 'tbl_1',
      name: 'Users',
      fieldCount: 5,
      ...validTimestamps,
    }
    const result = decodeOrThrow(tableSummarySchema)(input)
    expect(result.fieldCount).toBe(5)
    expect(result.recordCount).toBeUndefined()
  })
})

describe('recordSchema', () => {
  test('a stamp the engine could not read decodes as null', () => {
    const result = decodeOrThrow(recordSchema)({
      id: 'rec_1',
      fields: {},
      createdAt: null,
      updatedAt: null,
    })
    expect([result.createdAt, result.updatedAt]).toEqual([null, null])
  })

  test('still refuses a stamp that is not a date-time', () => {
    expect(() =>
      decodeOrThrow(recordSchema)({
        id: 'rec_1',
        fields: {},
        createdAt: 'sometime last spring',
        updatedAt: null,
      })
    ).toThrow()
  })

  test('validates record with fields', () => {
    const input = {
      id: 'rec_1',
      fields: { name: 'John', age: 30 },
      ...validTimestamps,
    }
    const result = decodeOrThrow(recordSchema)(input)
    expect(result.id).toBe('rec_1')
    expect(result.fields).toEqual({ name: 'John', age: 30 })
  })

  test('keeps an id beyond 2^53 exact as a string', () => {
    const input = {
      id: '9007199254740993',
      fields: {},
      ...validTimestamps,
    }
    const result = decodeOrThrow(recordSchema)(input)
    expect(result.id).toBe('9007199254740993')
  })

  test('rejects a numeric id', () => {
    const input = {
      id: 123,
      fields: {},
      ...validTimestamps,
    }
    expect(() => decodeOrThrow(recordSchema)(input)).toThrow()
  })

  test('validates optional createdBy/updatedBy', () => {
    const input = {
      id: 'rec_1',
      fields: {},
      createdBy: 'user_1',
      updatedBy: 'user_2',
      ...validTimestamps,
    }
    const result = decodeOrThrow(recordSchema)(input)
    expect(result.createdBy).toBe('user_1')
  })

  test('keeps the _writeOnly presence block on the wire', () => {
    const input = {
      id: 'rec_1',
      fields: { sso_client_id: 'client-7f3a' },
      _writeOnly: { sso_client_secret: true, signing_key: false },
      ...validTimestamps,
    }
    const result = decodeOrThrow(recordSchema)(input)
    expect(result._writeOnly).toEqual({ sso_client_secret: true, signing_key: false })
  })

  test('keeps the _disabled block naming the controls disabled on the record', () => {
    const input = {
      id: 'rec_1',
      fields: { name: 'Atelier Durand' },
      _disabled: ['field:start_sprint', 'projects:0:1'],
      ...validTimestamps,
    }
    const result = decodeOrThrow(recordSchema)(input)
    expect(result._disabled).toEqual(['field:start_sprint', 'projects:0:1'])
  })

  test('rejects a _disabled block carrying anything but control ids', () => {
    const input = {
      id: 'rec_1',
      fields: {},
      _disabled: [{ id: 'field:start_sprint', credit_balance: 3 }],
      ...validTimestamps,
    }
    expect(() => decodeOrThrow(recordSchema)(input)).toThrow()
  })

  test('rejects a _writeOnly block carrying a value instead of a presence flag', () => {
    const input = {
      id: 'rec_1',
      fields: {},
      _writeOnly: { sso_client_secret: 'the-secret' },
      ...validTimestamps,
    }
    expect(() => decodeOrThrow(recordSchema)(input)).toThrow()
  })
})

describe('listTablesResponseSchema', () => {
  test('validates the bare array the route answers', () => {
    const input = [{ id: '1', name: 'Users', ...validTimestamps }]
    const result = decodeOrThrow(listTablesResponseSchema)(input)
    expect(result).toHaveLength(1)
    expect(result[0]?.name).toBe('Users')
  })

  test('validates an empty list', () => {
    expect(decodeOrThrow(listTablesResponseSchema)([])).toEqual([])
  })

  test('rejects the envelope the route never sends', () => {
    expect(() => decodeOrThrow(listTablesResponseSchema)({ tables: [] })).toThrow()
  })
})

describe('getTableResponseSchema', () => {
  test('validates get table response', () => {
    const input = {
      table: {
        id: 'tbl_1',
        name: 'Users',
        fields: [],
        views: [],
        ...validTimestamps,
      },
    }
    const result = decodeOrThrow(getTableResponseSchema)(input)
    expect(result.table.id).toBe('tbl_1')
  })
})

describe('listRecordsResponseSchema', () => {
  test('validates records with pagination', () => {
    const input = {
      records: [{ id: 'rec_1', fields: { name: 'John' }, ...validTimestamps }],
      pagination: {
        page: 1,
        limit: 20,
        offset: 0,
        total: 1,
        totalPages: 1,
        hasNextPage: false,
        hasPreviousPage: false,
      },
    }
    const result = decodeOrThrow(listRecordsResponseSchema)(input)
    expect(result.records).toHaveLength(1)
    expect(result.pagination?.total).toBe(1)
  })

  test('validates with aggregations', () => {
    const input = {
      records: [],
      aggregations: { count: '42', sum: { price: 1500 } },
    }
    const result = decodeOrThrow(listRecordsResponseSchema)(input)
    expect(result.aggregations?.count).toBe('42')
  })

  test('names the organisations of its records by id, null once one is erased', () => {
    const named = { records: [], organizations: { org_1: 'Brindle Joinery', org_9: null } }
    expect(decodeOrThrow(listRecordsResponseSchema)(named).organizations).toEqual(
      named.organizations
    )
    expect(decodeOrThrow(listRecordsResponseSchema)({ records: [] })).not.toHaveProperty(
      'organizations'
    )
    expect(() =>
      decodeOrThrow(listRecordsResponseSchema)({ records: [], organizations: ['org_1'] })
    ).toThrow()
  })
})

describe('getRecordResponseSchema', () => {
  test('validates flattened record response', () => {
    const input = {
      id: 'rec_1',
      fields: { name: 'John' },
      ...validTimestamps,
    }
    const result = decodeOrThrow(getRecordResponseSchema)(input)
    expect(result.id).toBe('rec_1')
    expect(result.fields).toEqual({ name: 'John' })
  })

  test('names the organisation of the record, and leaves a field of that name alone', () => {
    const record = { id: 'rec_1', fields: { name: 'John' }, ...validTimestamps }
    const read = (organizations: unknown) =>
      decodeOrThrow(getRecordResponseSchema)({ ...record, organizations }).organizations
    expect(read({ org_1: 'Brindle Joinery' })).toEqual({ org_1: 'Brindle Joinery' })
    expect(read({ org_9: null })).toEqual({ org_9: null })
    // A table with a text field named `organizations` repeats it at the root
    expect(read('Two partners')).toBe('Two partners')
  })
})

describe('batch operation response schemas', () => {
  test('batchCreateRecordsResponseSchema validates', () => {
    const input = {
      records: [{ id: 'rec_1', fields: { name: 'John' }, ...validTimestamps }],
      created: 1,
    }
    const result = decodeOrThrow(batchCreateRecordsResponseSchema)(input)
    expect(result.created).toBe(1)
  })

  test('batchDeleteRecordsResponseSchema validates', () => {
    const result = decodeOrThrow(batchDeleteRecordsResponseSchema)({ deleted: 5 })
    expect(result.deleted).toBe(5)
  })

  test('batchRestoreRecordsResponseSchema validates', () => {
    const result = decodeOrThrow(batchRestoreRecordsResponseSchema)({ success: true, restored: 3 })
    expect(result.success).toBe(true)
    expect(result.restored).toBe(3)
  })
})

describe('getTablePermissionsResponseSchema', () => {
  test('validates permissions response', () => {
    const input = {
      table: { read: true, create: true, update: false, delete: false },
      fields: {
        name: { read: true, write: true },
        secret: { read: false, write: false },
      },
    }
    const result = decodeOrThrow(getTablePermissionsResponseSchema)(input)
    expect(result.table.read).toBe(true)
    expect(result.fields['name']?.write).toBe(true)
    expect(result.fields['secret']?.read).toBe(false)
  })
})

describe('getViewResponseSchema', () => {
  test('validates view with filters and sorts', () => {
    const input = {
      id: 'view_1',
      name: 'Active Users',
      filters: { and: [{ field: 'status', operator: 'equals', value: 'active' }] },
      sorts: [{ field: 'name', direction: 'asc' as const }],
      fields: ['name', 'email'],
    }
    const result = decodeOrThrow(getViewResponseSchema)(input)
    expect(result.name).toBe('Active Users')
    expect(result.sorts).toHaveLength(1)
  })

  test('validates minimal view', () => {
    const input = { id: 'view_1', name: 'Default' }
    const result = decodeOrThrow(getViewResponseSchema)(input)
    expect(result.filters).toBeUndefined()
    expect(result.sorts).toBeUndefined()
  })

  test('keeps a numeric view id a number', () => {
    const result = decodeOrThrow(getViewResponseSchema)({ id: 2, name: 'Shipped' })
    expect(result.id).toBe(2)
  })

  test('rejects invalid sort direction', () => {
    expect(() =>
      decodeOrThrow(getViewResponseSchema)({
        id: 'view_1',
        name: 'Test',
        sorts: [{ field: 'name', direction: 'invalid' }],
      })
    ).toThrow()
  })
})

describe('getViewRecordsResponseSchema — a ratio over the view', () => {
  test('carries the two counts and their percentage, null over an empty denominator', () => {
    const answer = decodeOrThrow(getViewRecordsResponseSchema)({
      records: [],
      ratio: { numerator: 30, denominator: 150, percent: 20 },
    })
    expect(answer.ratio).toEqual({ numerator: 30, denominator: 150, percent: 20 })
    const empty = decodeOrThrow(getViewRecordsResponseSchema)({
      records: [],
      ratio: { numerator: 0, denominator: 0, percent: null },
    })
    expect(empty.ratio?.percent).toBeNull()
  })

  test('omits the ratio when none was asked', () => {
    expect(decodeOrThrow(getViewRecordsResponseSchema)({ records: [] }).ratio).toBeUndefined()
  })
})

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

describe('the empty pages a row rule answers', () => {
  const empty = { total: 0, limit: 0, offset: 0 }

  test('the list keeps its appliedQuery null', () => {
    expectUnchanged(emptyListRecordsResponseSchema, {
      records: [],
      pagination: empty,
      appliedQuery: null,
    })
  })

  test('the trash has no appliedQuery at all', () => {
    expectUnchanged(emptyListRecordsResponseSchema, { records: [], pagination: empty })
  })

  test('a view keeps the requested limit and the keys the request asked for', () => {
    expectUnchanged(emptyViewRecordsResponseSchema, {
      records: [],
      pagination: { total: 0, limit: 25, offset: 50 },
      aggregations: { count: 0 },
      groups: [],
      ratio: { numerator: 0, denominator: 0, percent: null },
    })
  })

  test('an empty page cannot claim a row', () => {
    const body = { records: [], pagination: { total: 1, limit: 0, offset: 0 } }
    expect(() => decodeOrThrow(emptyListRecordsResponseSchema)(body)).toThrow()
  })
})

describe('unchangedRecordResponseSchema', () => {
  test('keeps the record under its key, any field value and the authors included', () => {
    const body = {
      record: {
        id: '7',
        fields: { title: 'Q1 Report', tags: [{ id: 1, label: 'finance' }] },
        createdAt: '2026-10-30T09:15:00.000Z',
        updatedAt: '2026-10-30T09:16:00.000Z',
        createdBy: 'u-1',
      },
    }
    const decoded = decodeOrThrow(unchangedRecordResponseSchema)(body)
    expect(decoded).toEqual(body)
    expect(Object.keys(decoded.record)).toEqual(Object.keys(body.record))
  })

  test('rejects the flat answer of a PATCH that wrote', () => {
    expect(() =>
      decodeOrThrow(unchangedRecordResponseSchema)({
        id: '7',
        fields: {},
        createdAt: '2026-10-30T09:15:00.000Z',
        updatedAt: '2026-10-30T09:16:00.000Z',
      })
    ).toThrow()
  })
})

describe('updateRecordResponseSchema', () => {
  const stamps = { createdAt: '2026-10-30T09:15:00.000Z', updatedAt: '2026-10-30T09:16:00.000Z' }

  test('keeps the flat fields and the blocks beside the envelope', () => {
    const decoded = decodeOrThrow(updateRecordResponseSchema)({
      title: 'Q1 Report',
      id: '7',
      fields: { title: 'Q1 Report', pages: 12 },
      ...stamps,
      updatedBy: 'u-1',
      _writeOnly: { secret: true },
    })
    expect(decoded).toEqual({
      id: '7',
      fields: { title: 'Q1 Report', pages: 12 },
      ...stamps,
      updatedBy: 'u-1',
      title: 'Q1 Report',
      _writeOnly: { secret: true },
    })
  })
})

describe('tableRetentionResponseSchema', () => {
  test('answers the rows deleted, by table', () => {
    expectUnchanged(tableRetentionResponseSchema, { deleted: { audit: 2, sessions: 0 } })
  })
})
