/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fieldPathsByStep,
  fieldPathsOf,
  fieldReferencePath,
  fieldsMapOf,
  safeFieldName,
  sourceFieldsOf,
} from './set-fields-service'

describe('sourceFieldsOf', () => {
  test('reads one pair from the inputs, or a list of pairs', () => {
    expect(sourceFieldsOf({ name: 'name', value: 'value' }, { name: 'crmId', value: 3 })).toEqual({
      pairs: [{ name: 'crmId', value: 3 }],
      dotted: false,
      keepsInput: false,
    })
    expect(
      sourceFieldsOf(
        { list: 'variables', name: 'name', value: 'value' },
        { variables: [{ name: 'a', value: 1 }, { value: 2 }, { name: '', value: 3 }] }
      )?.pairs
    ).toEqual([{ name: 'a', value: 1 }])
  })

  test('names no field: undefined', () => {
    expect(sourceFieldsOf({ list: 'variables', name: 'name', value: 'value' }, {})).toBeUndefined()
  })

  test('dot notation holds unless switched off; keeping the input only when said', () => {
    const spec = {
      list: 'fields',
      name: 'name',
      value: 'value',
      dotted: 'dotNotation',
      keepsInput: 'includeOtherFields',
    }
    const fields = [{ name: 'a', value: 1 }]
    expect(sourceFieldsOf(spec, { fields })).toMatchObject({ dotted: true, keepsInput: false })
    expect(
      sourceFieldsOf(spec, { fields, dotNotation: false, includeOtherFields: true })
    ).toMatchObject({ dotted: false, keepsInput: true })
  })
})

describe('safeFieldName', () => {
  test('keeps an identifier-safe name and snake-cases any other', () => {
    expect(safeFieldName('crmId')).toBe('crmId')
    expect(safeFieldName('_two')).toBe('_two')
    expect(safeFieldName('first name')).toBe('first_name')
    expect(safeFieldName('2fa')).toBe('field_2fa')
    expect(safeFieldName('result')).toBe('result_field')
    expect(safeFieldName('x'.repeat(70)).length).toBeLessThanOrEqual(64)
  })
})

describe('fieldsMapOf and fieldPathsOf', () => {
  test('a dotted name nests under its first segment when the source reads it as a path', () => {
    const fields = {
      pairs: [
        { name: 'address.city', value: 'Lyon' },
        { name: 'address.zip', value: '69002' },
        { name: 'first name', value: 'Ada' },
      ],
      dotted: true,
      keepsInput: false,
    }
    expect(fieldsMapOf(fields, (value) => value)).toEqual({
      address: { city: 'Lyon', zip: '69002' },
      first_name: 'Ada',
    })
    expect(fieldPathsOf({ ...fields, dotted: false }).get('address.city')).toEqual(['address_city'])
  })

  test('every value goes through the renderer', () => {
    const fields = { pairs: [{ name: 'a', value: 1 }], dotted: false, keepsInput: false }
    expect(fieldsMapOf(fields, (value) => `<${String(value)}>`)).toEqual({ a: '<1>' })
  })
})

describe('fieldReferencePath', () => {
  const paths = new Map([
    ['first name', ['first_name']],
    ['address.city', ['address', 'city']],
  ])

  test('a reference to a renamed field follows it, whichever way the dotted name is written', () => {
    expect(fieldReferencePath(['first name'], paths)).toEqual(['first_name'])
    expect(fieldReferencePath(['address.city'], paths)).toEqual(['address', 'city'])
    expect(fieldReferencePath(['address', 'city'], paths)).toEqual(['address', 'city'])
    expect(fieldReferencePath(['first name', 'length'], paths)).toEqual(['first_name', 'length'])
  })

  test('any other path is left alone', () => {
    expect(fieldReferencePath(['other'], paths)).toEqual(['other'])
    expect(fieldReferencePath(['x'], undefined)).toEqual(['x'])
  })
})

describe('fieldPathsByStep', () => {
  test('holds the set steps only', () => {
    const map = fieldPathsByStep(
      [
        {
          id: '2',
          name: 'Set',
          kind: 'app-action',
          app: 'util:SetVariable2',
          operation: '',
          inputs: { name: 'deal stage', value: 'won' },
        },
        { id: '3', name: 'Code', kind: 'code', lang: 'javascript', source: '' },
      ],
      'make'
    )
    expect([...map.keys()]).toEqual(['2'])
    expect(map.get('2')?.get('deal stage')).toEqual(['deal_stage'])
  })
})
