/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { invalidClassesFor, invalidValueFor, validValueFor, type FieldSignal } from './value-picker'

const CLOCK = '2026-09-24T10:00:00.000Z'
const input = (over: Partial<FieldSignal>): FieldSignal => ({
  tag: 'input',
  required: false,
  ...over,
})

describe('validValueFor', () => {
  test('type wins over inputmode, which wins over the default text', () => {
    expect(validValueFor(input({ type: 'email', inputmode: 'numeric' }), CLOCK)).toEqual({
      kind: 'text',
      value: 'explore@capture.example',
    })
    expect(validValueFor(input({ type: 'text', inputmode: 'numeric', min: '5' }), CLOCK)).toEqual({
      kind: 'text',
      value: '5',
    })
    expect(validValueFor(input({}), CLOCK)).toEqual({ kind: 'text', value: 'Explore value' })
  })

  test('dates come from the clock, never the machine', () => {
    expect(validValueFor(input({ type: 'date' }), CLOCK)).toEqual({
      kind: 'text',
      value: '2026-09-24',
    })
    expect(validValueFor(input({ type: 'datetime-local' }), CLOCK)).toEqual({
      kind: 'text',
      value: '2026-09-24T10:00',
    })
  })

  test('a select takes its first REAL option; a file follows accept; maxlength is respected', () => {
    expect(
      validValueFor({ tag: 'select', required: true, options: ['', 'usr_8f2', 'usr_9a1'] }, CLOCK)
    ).toEqual({
      kind: 'select',
      value: 'usr_8f2',
    })
    expect(validValueFor({ tag: 'select', required: true, options: [''] }, CLOCK).kind).toBe('skip')
    expect(validValueFor(input({ type: 'file', accept: 'application/pdf' }), CLOCK)).toEqual({
      kind: 'file',
      synth: 'pdf',
      name: 'explore.pdf',
    })
    expect(validValueFor(input({ maxlength: 3 }), CLOCK)).toEqual({ kind: 'text', value: 'Exp' })
    expect(validValueFor(input({ type: 'hidden' }), CLOCK).kind).toBe('skip')
  })
})

describe('invalid classes', () => {
  test('only the classes the control can refuse apply', () => {
    expect(invalidClassesFor(input({ type: 'email', required: true }))).toEqual([
      'empty-required',
      'bad-email',
    ])
    expect(invalidClassesFor(input({ type: 'number', max: '10' }))).toEqual(['out-of-range'])
    expect(invalidClassesFor(input({ maxlength: 4, pattern: '[a-z]+' }))).toEqual([
      'too-long',
      'pattern-mismatch',
    ])
    expect(invalidClassesFor(input({}))).toEqual([])
  })

  test('each class has its breaking value', () => {
    expect(invalidValueFor('too-long', input({ maxlength: 4 }))).toEqual({
      kind: 'text',
      value: 'xxxxxxxxx',
    })
    expect(invalidValueFor('out-of-range', input({ type: 'number', max: '10' }))).toEqual({
      kind: 'text',
      value: '11',
    })
    expect(invalidValueFor('empty-required', { tag: 'select', required: true })).toEqual({
      kind: 'select',
      value: '',
    })
  })
})
