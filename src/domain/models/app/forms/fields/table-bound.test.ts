/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { TableBoundFieldSchema } from './table-bound'

describe('TableBoundFieldSchema', () => {
  it('decodes a minimal table-bound field', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'email',
    })
    expect(result.kind).toBe('table-field')
    expect(result.column).toBe('email')
  })

  it('rejects an empty column name', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({ kind: 'table-field', column: '' })
    ).toThrow()
  })

  it('rejects wrong kind discriminator', () => {
    expect(() =>
      Schema.decodeUnknownSync(TableBoundFieldSchema)({ kind: 'standalone', column: 'email' })
    ).toThrow()
  })

  it('passes through commonFieldProps such as label and helpText', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'email',
      label: 'Email',
      helpText: 'Your email address',
    })
    expect(result.label).toBe('Email')
    expect(result.helpText).toBe('Your email address')
  })

  it('accepts recordAudio on an attachment column with a two-hour cap', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'enregistrement',
      accept: 'audio/*',
      recordAudio: { maxDurationSeconds: 7200 },
    })
    expect(result.recordAudio).toEqual({ maxDurationSeconds: 7200 })
  })

  it('rejects a recordAudio cap above two hours', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'enregistrement',
        recordAudio: { maxDurationSeconds: 7201 },
      })
    ).toThrow()
  })

  it('accepts a takenMessage an author writes for a value already held', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'email',
      takenMessage: 'This email is already registered',
    })
    expect(result.takenMessage).toBe('This email is already registered')
  })

  it('rejects an empty takenMessage', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'email',
        takenMessage: '',
      })
    ).toThrow()
  })
})

describe('TableBoundFieldSchema — a lookup default', () => {
  const decode = Schema.decodeUnknownSync(TableBoundFieldSchema)

  it('accepts a default naming the related row by a condition', () => {
    const field = decode({
      kind: 'table-field',
      column: 'product',
      defaultValue: {
        lookup: { table: 'products', where: { field: 'name', operator: 'eq', value: 'Temps' } },
      },
    })
    expect(field.defaultValue).toEqual({
      lookup: { table: 'products', where: { field: 'name', operator: 'eq', value: 'Temps' } },
    })
  })

  it('keeps accepting literal and reference defaults', () => {
    expect(
      decode({ kind: 'table-field', column: 'source', defaultValue: 'website' }).defaultValue
    ).toBe('website')
    expect(decode({ kind: 'table-field', column: 'hours', defaultValue: 1 }).defaultValue).toBe(1)
  })

  it('refuses a lookup without a table or without a condition', () => {
    expect(() =>
      decode({
        kind: 'table-field',
        column: 'product',
        defaultValue: { lookup: { where: { field: 'name', operator: 'eq', value: 'Temps' } } },
      })
    ).toThrow()
    expect(() =>
      decode({
        kind: 'table-field',
        column: 'product',
        defaultValue: { lookup: { table: 'products' } },
      })
    ).toThrow()
  })

  it('accepts options, the subset of a select column a field offers, in the listed order', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'plan',
      options: [{ value: 'standard' }, { value: 'starter', label: 'Starter (monthly)' }],
    })
    expect(result.options).toEqual([
      { value: 'standard' },
      { value: 'starter', label: 'Starter (monthly)' },
    ])
  })

  it('rejects an empty options list', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({ kind: 'table-field', column: 'plan', options: [] })
    ).toThrow()
  })

  it('rejects an option given as a bare string', () => {
    expect(() =>
      Schema.decodeUnknownSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'plan',
        options: ['starter'],
      })
    ).toThrow()
  })
})

describe('TableBoundFieldSchema — the picker options of an attachment column', () => {
  it('accepts capture and pickerLabel', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'screenshot',
      capture: 'environment',
      pickerLabel: 'Take a photo',
    })
    expect(result.capture).toBe('environment')
    expect(result.pickerLabel).toBe('Take a photo')
  })

  it('rejects a capture value other than user or environment', () => {
    expect(() =>
      Schema.decodeUnknownSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'screenshot',
        capture: 'front',
      })
    ).toThrow()
  })
})

describe('TableBoundFieldSchema question shapes', () => {
  it('carries a scale for an integer column', () => {
    const field = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'ease',
      scale: { min: 1, max: 7, minLabel: 'Very hard', maxLabel: 'Very easy' },
    })
    expect(field.scale?.max).toBe(7)
  })

  it('carries a matrix for a json column', () => {
    const field = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'ratings',
      matrix: {
        rows: [{ value: 'venue' }, { value: 'catering' }],
        columns: [{ value: 'yes' }, { value: 'no' }],
      },
    })
    expect(field.matrix?.rows).toHaveLength(2)
  })

  it('carries the ranking switch for a multi-select column', () => {
    expect(
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'tops',
        ranking: true,
      }).ranking
    ).toBe(true)
  })

  it('refuses a ranking switch that is not a boolean', () => {
    expect(() =>
      Schema.decodeUnknownSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'tops',
        ranking: 'yes',
      })
    ).toThrow()
  })

  it('decodes a subset option with a picture and a condition, a mask and an enabledWhen', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'plan',
      options: [
        { value: 'flex-desk', image: '/plans/flex.avif' },
        {
          value: 'private-office',
          image: '/plans/office.avif',
          visibleWhen: { field: 'team_size', operator: 'gte', value: 3 },
        },
      ],
      enabledWhen: { field: 'joining', operator: 'eq', value: 'yes' },
    })
    expect(result.options?.[1]?.visibleWhen).toMatchObject({ operator: 'gte' })
    expect(result.enabledWhen).toMatchObject({ field: 'joining' })
    expect(
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'phone',
        mask: '## ## ## ## ##',
      }).mask
    ).toBe('## ## ## ## ##')
  })

  it('refuses media on a question read from an address outside the rules', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'plan',
        media: { type: 'embed', src: 'https://example.org/video/1', title: 'Tour' },
      })
    ).toThrow('https://example.org/video/1')
  })

  it('takes a width and the end column of a date range', () => {
    const result = Schema.decodeSync(TableBoundFieldSchema)({
      kind: 'table-field',
      column: 'check_in',
      rangeEnd: 'check_out',
      width: 'half',
    })
    expect(result.rangeEnd).toBe('check_out')
    expect(result.width).toBe('half')
  })

  it('refuses an empty range end', () => {
    expect(() =>
      Schema.decodeSync(TableBoundFieldSchema)({
        kind: 'table-field',
        column: 'check_in',
        rangeEnd: '',
      })
    ).toThrow()
  })
})
