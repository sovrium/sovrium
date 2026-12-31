/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampPostgresColumnTypes } from '../sql/sql-postgres-column-types'
import {
  columnConversionExpression,
  generateAlterColumnTypeStatement,
  retypedColumnConversions,
  translatableFieldsOf,
} from './column-type-conversion'
import type { Fields } from '@/domain/models/app/tables/fields'

const field = (name: string, type: string, extra: object = {}): Fields[number] =>
  ({ id: 1, name, type, ...extra }) as unknown as Fields[number]

describe('the in-place conversion of a text column', () => {
  test('short text becomes an integer through its cast, as long text does', () => {
    const usedBytes = field('used_bytes', 'integer')
    expect(generateAlterColumnTypeStatement('disks', usedBytes, 'character varying')).toBe(
      'ALTER TABLE disks ALTER COLUMN used_bytes TYPE INTEGER USING used_bytes::INTEGER'
    )
    expect(generateAlterColumnTypeStatement('disks', usedBytes, 'text')).toBe(
      'ALTER TABLE disks ALTER COLUMN used_bytes TYPE INTEGER USING used_bytes::INTEGER'
    )
  })

  test('text becomes a number or a checkbox through its cast too', () => {
    expect(
      generateAlterColumnTypeStatement('disks', field('ratio', 'number'), 'character varying')
    ).toMatch(/ USING ratio::DECIMAL/)
    expect(generateAlterColumnTypeStatement('disks', field('active', 'checkbox'), 'text')).toMatch(
      / USING active::BOOLEAN$/
    )
  })

  test('an integer becomes a number with no USING clause', () => {
    expect(
      generateAlterColumnTypeStatement('disks', field('used_bytes', 'number'), 'integer')
    ).not.toContain('USING')
  })
})

describe('the in-place conversion of a jsonb column to text', () => {
  const answers = field('answers', 'long-text')

  test.each(['json', 'multiple-attachments'])(
    'a %s field gives a text without quotes, and a list or an object as written',
    (type) => {
      const translatableBefore = translatableFieldsOf({ fields: [{ ...answers, type }] })
      expect(
        generateAlterColumnTypeStatement('forms', answers, 'jsonb', { translatableBefore })
      ).toBe(`ALTER TABLE forms ALTER COLUMN answers TYPE TEXT USING answers #>> '{}'`)
    }
  )

  test('a translatable field collapses to one language', () => {
    const translatableBefore = translatableFieldsOf({
      fields: [{ ...answers, translatable: true }],
    })
    expect(
      generateAlterColumnTypeStatement('forms', answers, 'jsonb', { translatableBefore })
    ).not.toContain(`answers #>> '{}'`)
  })
})

describe('columnConversionExpression', () => {
  test('a rebuild copies a widened integer through a plain cast to the new type', () => {
    expect(columnConversionExpression(field('used_bytes', 'number'), 'integer')).toMatch(
      /^CAST\(used_bytes AS DECIMAL/
    )
  })

  test('a rebuild copies text into an integer through the cast the in-place change uses', () => {
    expect(columnConversionExpression(field('used_bytes', 'integer'), 'character varying')).toBe(
      'used_bytes::INTEGER'
    )
  })

  test('a legacy interval duration is copied as its whole seconds', () => {
    expect(columnConversionExpression(field('prep_time', 'duration'), 'interval')).toBe(
      'ROUND(EXTRACT(EPOCH FROM prep_time))::INTEGER'
    )
  })
})

describe('retypedColumnConversions', () => {
  const fields = [
    field('label', 'single-line-text'),
    field('used_bytes', 'number'),
    field('quota_bytes', 'number'),
    field('used_pct', 'formula', { formula: 'used_bytes * 100 / quota_bytes' }),
    field('owner', 'relationship', { relatedTable: 'people' }),
    field('added', 'integer'),
  ]
  const existingColumns = new Map([
    ['id', { dataType: 'integer' }],
    ['label', { dataType: 'character varying' }],
    ['used_bytes', { dataType: 'integer' }],
    ['quota_bytes', { dataType: 'integer' }],
    ['used_pct', { dataType: 'integer' }],
    ['owner', { dataType: 'integer' }],
  ])
  const newColumns = new Map([
    ['id', { dataType: 'text' }],
    ['label', { dataType: 'character varying' }],
    ['used_bytes', { dataType: 'numeric' }],
    ['quota_bytes', { dataType: 'numeric' }],
    ['used_pct', { dataType: 'numeric' }],
    ['owner', { dataType: 'text' }],
    ['added', { dataType: 'integer' }],
  ])

  test('every shared field column whose type changed is copied through its conversion', () => {
    const conversions = retypedColumnConversions({ fields, existingColumns, newColumns })
    expect([...conversions.keys()]).toEqual(['used_bytes', 'quota_bytes'])
    expect(conversions.get('used_bytes')).toMatch(/^CAST\(used_bytes AS DECIMAL/)
  })

  test('a jsonb column becomes its text, one language only when it held a map of them', () => {
    const label = field('label', 'long-text')
    const jsonb = new Map([['label', { dataType: 'jsonb' }]])
    const text = new Map([['label', { dataType: 'text' }]])
    const params = { fields: [label], existingColumns: jsonb, newColumns: text }
    expect(retypedColumnConversions(params).get('label')).toBe(`label #>> '{}'`)
    const collapsed = retypedColumnConversions({
      ...params,
      translatableBefore: translatableFieldsOf({ fields: [{ ...label, translatable: true }] }),
    })
    expect(collapsed.get('label')).not.toBe(`label #>> '{}'`)
  })

  test('a column the postgres block types is copied through a cast to that type', () => {
    const [table] = stampPostgresColumnTypes(
      [{ id: 1, name: 'people', fields: [field('email', 'single-line-text')] }] as never,
      { columns: { 'people.email': 'citext' } } as never
    )
    const conversions = retypedColumnConversions({
      fields: table?.fields ?? [],
      existingColumns: new Map([['email', { dataType: 'character varying' }]]),
      newColumns: new Map([['email', { dataType: 'USER-DEFINED' }]]),
    })
    expect(conversions.get('email')).toBe('(email)::text::citext')
  })

  test('a column whose type is unchanged, a new column, a formula and a relationship are not converted', () => {
    const conversions = retypedColumnConversions({ fields, existingColumns, newColumns })
    const converted = ['label', 'added', 'used_pct', 'owner', 'id'].filter((name) =>
      conversions.has(name)
    )
    expect(converted).toEqual([])
  })
})

/**
 * A `single-attachment` column holds a bare storage key in `VARCHAR(255)` until
 * a top-level form references it, which turns on `storeMetadata` and makes it
 * `JSONB`. PostgreSQL refuses `varchar → jsonb` without a `USING` clause
 * ("column … cannot be cast automatically to type jsonb"), which would abort
 * the boot of an existing deployment the day a form starts using the column.
 *
 * The cast must keep every row readable by the attachment reader, which
 * promotes an object carrying `key` to `{ key, url… }`: a stored key `k`
 * becomes `{"key": k}`, and NULL — or an empty string, which the reader treats
 * as no file — becomes NULL.
 */
describe('a single-attachment column a form starts to reference (varchar → jsonb)', () => {
  const formReferenced = {
    id: 6,
    name: 'attachment',
    type: 'single-attachment',
    bucket: 'media',
    storeMetadata: true,
  } as unknown as Fields[number]

  test('the ALTER carries a USING clause, since PostgreSQL will not cast varchar to jsonb on its own', () => {
    const statement = generateAlterColumnTypeStatement(
      'messages',
      formReferenced,
      'character varying'
    )
    expect(statement).toStartWith('ALTER TABLE messages ALTER COLUMN attachment TYPE JSONB USING ')
  })

  test('a stored key becomes the object the attachment reader expects, {"key": <key>}', () => {
    const statement = generateAlterColumnTypeStatement(
      'messages',
      formReferenced,
      'character varying'
    )
    expect(statement).toContain("jsonb_build_object('key', attachment)")
  })

  test('NULL and the empty string both become NULL rather than an object with an empty key', () => {
    const statement = generateAlterColumnTypeStatement(
      'messages',
      formReferenced,
      'character varying'
    )
    const using = statement.slice(statement.indexOf(' USING ') + ' USING '.length)
    expect(using).toMatch(/attachment IS NULL/)
    expect(using).toMatch(/attachment = ''|NULLIF\(attachment, ''\)/)
    expect(using).toMatch(/THEN NULL|NULLIF/)
  })

  test('a TEXT column takes the same cast as a VARCHAR one', () => {
    expect(generateAlterColumnTypeStatement('messages', formReferenced, 'text')).toContain(
      "jsonb_build_object('key', attachment)"
    )
  })

  test('a column name that needs quoting is quoted wherever the cast names it', () => {
    const quoted = { ...formReferenced, name: 'Pièce jointe' } as unknown as Fields[number]
    const statement = generateAlterColumnTypeStatement('messages', quoted, 'character varying')
    expect(statement).toContain(`ALTER COLUMN "Pièce jointe" TYPE JSONB USING `)
    expect(statement).toContain(`jsonb_build_object('key', "Pièce jointe")`)
    expect(statement).not.toMatch(/[^"]Pièce jointe[^"]/)
  })

  test('a column that is already JSONB is not given the cast', () => {
    expect(generateAlterColumnTypeStatement('messages', formReferenced, 'jsonb')).not.toContain(
      'jsonb_build_object'
    )
  })
})

describe('a user field that starts to hold several people (text → text[])', () => {
  const crew = {
    id: 2,
    name: 'crew',
    type: 'user',
    allowMultiple: true,
  } as unknown as Fields[number]

  test('the stored account becomes a one-person list, and the key goes in the same statement', () => {
    const statement = generateAlterColumnTypeStatement('jobs', crew, 'text')
    expect(statement).toContain('DROP CONSTRAINT IF EXISTS jobs_crew_fkey, ')
    expect(statement).toContain('ELSE ARRAY[crew] END')
  })

  test('on a view-backed table the key is dropped under the config name it was created with', () => {
    const statement = generateAlterColumnTypeStatement('jobs_base', crew, 'text')
    expect(statement).toStartWith('ALTER TABLE jobs_base ')
    expect(statement).toContain('DROP CONSTRAINT IF EXISTS jobs_crew_fkey, ')
  })
})
