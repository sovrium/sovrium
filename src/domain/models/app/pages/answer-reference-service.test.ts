/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { outputPathsNamedIn, outputValuesAt } from './answer-reference-service'
import type { Languages } from '@/domain/models/app/languages'

const pathsIn = (value: unknown, languages?: Languages) =>
  outputPathsNamedIn(value, languages).map((path) => path.join('.'))

describe('outputPathsNamedIn', () => {
  test('reads a reference alone, inside an address and inside a sentence', () => {
    expect(pathsIn('$response.output.url')).toEqual(['url'])
    expect(pathsIn('/estimate?reference=$response.output.estimate.reference&done=1')).toEqual([
      'estimate.reference',
    ])
    expect(pathsIn('Slot held: $response.output.slot. See you then.')).toEqual(['slot'])
  })

  test('reads every reference of a text, and every text held at any depth', () => {
    expect(
      pathsIn([
        {
          navigate: '/q/$response.output.id',
          toast: { message: '$response.output.a and $response.output.b' },
        },
        undefined,
      ])
    ).toEqual(['id', 'a', 'b'])
  })

  test('reads a list position, and stops at the filter written after a path', () => {
    expect(pathsIn('$response.output.items.0.name')).toEqual(['items.0.name'])
    expect(pathsIn('$response.output.name|nobody')).toEqual(['name'])
  })

  test('reads no path in the whole output, in the run itself or in another key', () => {
    expect(pathsIn('$response.output')).toEqual([])
    expect(pathsIn('$response.id is $response.status')).toEqual([])
    expect(pathsIn('$response.outputs.a')).toEqual([])
    expect(pathsIn('$record.output.a')).toEqual([])
    expect(pathsIn({ close: true, duration: 3 })).toEqual([])
  })

  test('reads a translated message in every language of the app', () => {
    const languages = {
      default: 'en',
      supported: [],
      translations: {
        en: { held: 'Slot held: $response.output.slot' },
        fr: { held: 'Créneau de $response.output.client : $response.output.slot' },
      },
    } as unknown as Languages
    expect(pathsIn('$t:held', languages)).toEqual(['slot', 'client', 'slot'])
    expect(pathsIn('$t:held')).toEqual([])
  })
})

describe('outputValuesAt', () => {
  const output = {
    estimate: {
      reference: 'E-2041',
      margin: '38 %',
      lines: [{ label: 'Spring' }, { label: 'Dial' }],
    },
    slot: 'Tuesday 14:30',
    paid: false,
    count: 0,
    note: null,
    at: new Date('2026-03-02T09:00:00.000Z'),
  }
  const valuesAt = (...paths: readonly string[]) =>
    outputValuesAt(
      output,
      paths.map((path) => path.split('.'))
    )

  test('keeps each named value at its place and nothing beside it', () => {
    expect(valuesAt('estimate.reference')).toEqual({ estimate: { reference: 'E-2041' } })
    expect(valuesAt('estimate.reference', 'estimate.lines.1.label', 'slot')).toEqual({
      estimate: { reference: 'E-2041', lines: { 1: { label: 'Dial' } } },
      slot: 'Tuesday 14:30',
    })
  })

  test('keeps a false, a zero, a date as its text and the length of a list', () => {
    expect(valuesAt('paid', 'count', 'at', 'estimate.lines.length')).toEqual({
      paid: false,
      count: 0,
      at: '2026-03-02T09:00:00.000Z',
      estimate: { lines: { length: 2 } },
    })
  })

  test('keeps nothing for a path ending on an object, a list, null, or nothing', () => {
    expect(valuesAt('estimate')).toBeUndefined()
    expect(valuesAt('estimate.lines')).toBeUndefined()
    expect(valuesAt('note')).toBeUndefined()
    expect(
      valuesAt('missing.deeper', 'slot.length', 'constructor.name', '__proto__')
    ).toBeUndefined()
    expect(valuesAt()).toBeUndefined()
    expect(outputValuesAt(undefined, [['slot']])).toBeUndefined()
  })
})
