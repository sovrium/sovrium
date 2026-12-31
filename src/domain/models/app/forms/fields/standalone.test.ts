/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import {
  FormAddressSchema,
  FormFieldOptionSchema,
  FormMatrixSchema,
  FormOtherChoiceSchema,
  FormRatingSchema,
  FormScaleSchema,
  StandaloneFieldSchema,
  StandaloneInputTypeSchema,
} from './standalone'

const STANDALONE_INPUT_TYPES = [
  'short-text',
  'long-text',
  'email',
  'url',
  'phone',
  'number',
  'date',
  'datetime',
  'time',
  'duration',
  'date-range',
  'select',
  'multi-select',
  'checkbox',
  'radio',
  'rating',
  'attachment',
  'scale',
  'matrix',
  'ranking',
  'address',
  'location',
  'color',
  'password',
  'rich-text',
] as const

describe('StandaloneInputTypeSchema', () => {
  it.each(STANDALONE_INPUT_TYPES.map((t) => [t] as const))('accepts %s', (kind) => {
    expect(Schema.decodeSync(StandaloneInputTypeSchema)(kind)).toBe(kind)
  })

  it('rejects an unknown input type', () => {
    expect(() => Schema.decodeUnknownSync(StandaloneInputTypeSchema)('signature')).toThrow()
  })
})

describe('StandaloneFieldSchema', () => {
  it('decodes a minimal email field', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'email',
      inputType: 'email',
    })
    expect(result.name).toBe('email')
    expect(result.inputType).toBe('email')
  })

  it('decodes a select field with options', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'role',
      inputType: 'select',
      options: [{ value: 'engineer', label: 'Engineer' }, { value: 'designer' }],
    })
    expect(result.options?.length).toBe(2)
    expect(result.options?.[0]?.label).toBe('Engineer')
    expect(result.options?.[1]?.label).toBeUndefined()
  })

  it('decodes an attachment field with accept and maxFiles', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'cv',
      inputType: 'attachment',
      accept: 'application/pdf',
      maxFiles: 3,
    })
    expect(result.accept).toBe('application/pdf')
    expect(result.maxFiles).toBe(3)
  })

  it('rejects maxFiles=0 (must be > 0)', () => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'cv',
        inputType: 'attachment',
        maxFiles: 0,
      })
    ).toThrow()
  })

  it('rejects non-integer maxFiles', () => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'cv',
        inputType: 'attachment',
        maxFiles: 1.5,
      })
    ).toThrow()
  })

  it('rejects name longer than 64 characters', () => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'a'.repeat(65),
        inputType: 'short-text',
      })
    ).toThrow()
  })

  it.each(['1email', 'email!', 'email field'])('rejects invalid name pattern: %s', (name) => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name,
        inputType: 'short-text',
      })
    ).toThrow()
  })

  it('rejects wrong kind discriminator', () => {
    expect(() =>
      Schema.decodeUnknownSync(StandaloneFieldSchema)({
        kind: 'table-field',
        name: 'email',
        inputType: 'email',
      })
    ).toThrow()
  })

  it('accepts recordAudio on an attachment field', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'enregistrement',
      inputType: 'attachment',
      accept: 'audio/*',
      recordAudio: { maxDurationSeconds: 900 },
    })
    expect(result.recordAudio).toEqual({ maxDurationSeconds: 900 })
  })

  it('accepts an empty recordAudio: the cap has a documented default', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'enregistrement',
      inputType: 'attachment',
      recordAudio: {},
    })
    expect(result.recordAudio).toEqual({})
  })

  it.each([0, 7201, 12.5])('rejects recordAudio.maxDurationSeconds = %p', (seconds) => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'enregistrement',
        inputType: 'attachment',
        recordAudio: { maxDurationSeconds: seconds },
      })
    ).toThrow()
  })
})

describe('the picker options of an attachment field', () => {
  it.each(['user', 'environment'] as const)('accepts capture: %s', (capture) => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'photo',
      inputType: 'attachment',
      capture,
    })
    expect(result.capture).toBe(capture)
  })

  it('rejects a capture value other than user or environment', () => {
    expect(() =>
      Schema.decodeUnknownSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'photo',
        inputType: 'attachment',
        capture: 'camera',
      })
    ).toThrow()
  })

  it('accepts a pickerLabel, a $t: key included, and rejects an empty one', () => {
    const decode = Schema.decodeUnknownSync(StandaloneFieldSchema)
    const field = { kind: 'standalone', name: 'photo', inputType: 'attachment' }
    expect(decode({ ...field, pickerLabel: '$t:inspection.takePhoto' }).pickerLabel).toBe(
      '$t:inspection.takePhoto'
    )
    expect(() => decode({ ...field, pickerLabel: '' })).toThrow()
  })
})

describe('FormScaleSchema', () => {
  it('decodes a labelled 1-to-5 scale', () => {
    const scale = Schema.decodeSync(FormScaleSchema)({
      min: 1,
      max: 5,
      minLabel: 'Very difficult',
      maxLabel: 'Very easy',
    })
    expect(scale.max).toBe(5)
    expect(scale.minLabel).toBe('Very difficult')
  })

  it('decodes the nps preset alone, its ends reworded by $t: keys', () => {
    const scale = Schema.decodeSync(FormScaleSchema)({
      preset: 'nps',
      maxLabel: '$t:survey.npsHigh',
    })
    expect(scale.preset).toBe('nps')
    expect(scale.min).toBeUndefined()
  })

  it.each([
    ['a first number above 1', { min: 2 }],
    ['a negative first number', { min: -1 }],
    ['a last number below 2', { max: 1 }],
    ['a last number above 10', { max: 11 }],
    ['a fractional last number', { max: 7.5 }],
    ['an unknown preset', { preset: 'csat' }],
  ])('refuses %s', (_case, input) => {
    expect(() => Schema.decodeUnknownSync(FormScaleSchema)(input)).toThrow()
  })

  it('carries the scale on a standalone field', () => {
    const field = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'recommend',
      inputType: 'scale',
      scale: { preset: 'nps' },
    })
    expect(field.scale?.preset).toBe('nps')
  })
})

describe('FormMatrixSchema', () => {
  const satisfaction = {
    rows: [
      { value: 'speed', label: 'Speed of service' },
      { value: 'staff', label: 'Friendliness of staff' },
    ],
    columns: [
      { value: 'poor', label: 'Poor' },
      { value: 'fair', label: 'Fair' },
      { value: 'good', label: 'Good' },
    ],
  }

  it('decodes rows answered on shared columns, one answer per row by default', () => {
    const matrix = Schema.decodeSync(FormMatrixSchema)(satisfaction)
    expect(matrix.rows).toHaveLength(2)
    expect(matrix.multiple).toBeUndefined()
  })

  it('decodes a matrix taking several answers per row', () => {
    expect(Schema.decodeSync(FormMatrixSchema)({ ...satisfaction, multiple: true }).multiple).toBe(
      true
    )
  })

  it('refuses a matrix with no row', () => {
    expect(() => Schema.decodeSync(FormMatrixSchema)({ ...satisfaction, rows: [] })).toThrow()
  })

  it('refuses a matrix with a single column', () => {
    expect(() =>
      Schema.decodeSync(FormMatrixSchema)({ ...satisfaction, columns: [{ value: 'yes' }] })
    ).toThrow()
  })

  it('carries the matrix on a standalone field, and options on a ranking one', () => {
    const grid = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'satisfaction',
      inputType: 'matrix',
      matrix: satisfaction,
    })
    expect(grid.matrix?.columns).toHaveLength(3)
    const ranking = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'priorities',
      inputType: 'ranking',
      options: [{ value: 'price' }, { value: 'quality' }],
    })
    expect(ranking.options?.map((option) => option.value)).toEqual(['price', 'quality'])
  })

  it('decodes options offered by a condition and drawn with a picture', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'workshop',
      inputType: 'radio',
      options: [
        {
          value: 'bread',
          label: 'Sourdough bread',
          image: '/workshops/bread.avif',
          visibleWhen: { field: 'day', operator: 'eq', value: 'saturday' },
        },
        { value: 'tasting', label: 'Open tasting', image: '/workshops/tasting.avif' },
      ],
    })
    expect(result.options?.[0]?.visibleWhen).toMatchObject({ field: 'day' })
    expect(result.options?.[1]?.image).toBe('/workshops/tasting.avif')
  })

  it('refuses an option picture read from javascript:, quoting it', () => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'workshop',
        inputType: 'radio',
        options: [{ value: 'bread', image: 'javascript:alert(1)' }],
      })
    ).toThrow('javascript:alert(1)')
  })

  it('decodes a mask, an enabledWhen and media on a question', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'vat_number',
      inputType: 'short-text',
      mask: 'FR## #########',
      enabledWhen: { field: 'has_vat_number', operator: 'eq', value: 'yes' },
      media: { type: 'pdf', src: '/help/vat.pdf', title: 'Where to find your VAT number' },
    })
    expect(result.mask).toBe('FR## #########')
    expect(result.enabledWhen).toMatchObject({ field: 'has_vat_number' })
    expect(result.media?.type).toBe('pdf')
  })

  it.each([
    ['a mask with nothing to fill', 'FR-'],
    ['a mask whose only placeholder is escaped', '\\#\\#'],
    ['a mask ending with a lone backslash', '## \\'],
    ['a mask longer than 64 characters', '#'.repeat(65)],
  ])('refuses %s', (_case, mask) => {
    expect(() =>
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'code',
        inputType: 'short-text',
        mask,
      })
    ).toThrow()
  })

  it('takes an escaped placeholder as a literal beside a real one', () => {
    expect(
      Schema.decodeSync(StandaloneFieldSchema)({
        kind: 'standalone',
        name: 'ticket',
        inputType: 'short-text',
        mask: '\\##-###',
      }).mask
    ).toBe('\\##-###')
  })
})

describe('FormRatingSchema', () => {
  it('accepts three to ten marks drawn as stars, hearts or thumbs-up', () => {
    expect(Schema.decodeSync(FormRatingSchema)({ max: 7, style: 'hearts' }).style).toBe('hearts')
    expect(Schema.decodeSync(FormRatingSchema)({ style: 'thumbs' }).style).toBe('thumbs')
  })

  it('refuses two or eleven marks and an unknown icon', () => {
    const decode = Schema.decodeUnknownSync(FormRatingSchema)
    expect(() => decode({ max: 2 })).toThrow()
    expect(() => decode({ max: 11 })).toThrow()
    expect(() => decode({ style: 'circles' })).toThrow()
  })
})

describe('FormOtherChoiceSchema', () => {
  it('accepts an empty object, a label and a length limit', () => {
    expect(Schema.decodeSync(FormOtherChoiceSchema)({})).toEqual({})
    expect(
      Schema.decodeSync(FormOtherChoiceSchema)({ label: 'Autre', maxLength: 80 }).maxLength
    ).toBe(80)
  })

  it('refuses a length limit outside 1 to 500', () => {
    expect(() => Schema.decodeSync(FormOtherChoiceSchema)({ maxLength: 501 })).toThrow()
  })
})

describe('the limit of a choice option', () => {
  const decodeOption = Schema.decodeUnknownSync(FormFieldOptionSchema)

  it('accepts a number of places and the count shown beside it', () => {
    const option = decodeOption({
      value: 'saturday',
      label: 'Saturday',
      limit: 20,
      showRemaining: true,
    })
    expect(option.limit).toBe(20)
    expect(option.showRemaining).toBe(true)
  })

  it('refuses a limit of zero, a fraction and one over 100000', () => {
    expect(() => decodeOption({ value: 'saturday', limit: 0 })).toThrow()
    expect(() => decodeOption({ value: 'saturday', limit: 2.5 })).toThrow()
    expect(() => decodeOption({ value: 'saturday', limit: 100_001 })).toThrow()
  })
})

describe('StandaloneFieldSchema width', () => {
  it('takes a question width', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'opening_time',
      inputType: 'time',
      width: 'third',
    })
    expect(result.width).toBe('third')
  })
})

describe('FormAddressSchema', () => {
  it('takes the parts asked, suggestions and their countries', () => {
    const result = Schema.decodeSync(StandaloneFieldSchema)({
      kind: 'standalone',
      name: 'home',
      inputType: 'address',
      label: 'Home address',
      address: { parts: ['street', 'city', 'postalCode'], autocomplete: true, countries: ['fr'] },
      className: 'col-span-full',
    })
    expect(result.address?.parts).toEqual(['street', 'city', 'postalCode'])
  })

  it('refuses a part it does not know, no part at all, and a country not written as two letters', () => {
    const decode = Schema.decodeUnknownExit(FormAddressSchema)
    expect(decode({ parts: ['street', 'county'] })._tag).toBe('Failure')
    expect(decode({ parts: [] })._tag).toBe('Failure')
    expect(decode({ autocomplete: true, countries: ['FRA'] })._tag).toBe('Failure')
  })
})
