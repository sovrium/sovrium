/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withWriteOnlyControls } from './crud-form-write-only'
import type { ResolvedFieldDef } from './crud-form-types'
import type { Tables } from '@/domain/models/app/tables'

const plots = {
  id: 1,
  name: 'plots',
  fields: [
    { id: 1, name: 'plot', type: 'single-line-text' },
    { id: 2, name: 'word_left', type: 'single-line-text', required: true },
    { id: 3, name: 'gate_code', type: 'single-line-text', writeOnly: true },
  ],
} as unknown as Tables[number]

const defOf = (name: string): ResolvedFieldDef => ({
  name,
  type: 'single-line-text',
  required: true,
  displayLabel: name,
})
const asked = ['plot', 'word_left', 'gate_code'].map(defOf)

const drawnFor = (component: { readonly props?: unknown } | undefined) =>
  withWriteOnlyControls(asked, {
    table: plots,
    record: { plot: 'Plot 12', _writeOnly: { gate_code: true, word_left: true } },
    context: {},
    component,
  })

describe('withWriteOnlyControls — a field the form offers unread', () => {
  const offered = { props: { _writableWriteOnly: ['word_left', 'gate_code'] } }

  test('it is drawn as declared, keeps what is stored when left empty, and says nothing of it', () => {
    expect(drawnFor(offered)[1]).toEqual({
      ...defOf('word_left'),
      required: false,
      writeOnly: true,
    })
  })

  test('a write-only field keeps its masked control and its helper', () => {
    const drawn = drawnFor(offered)[2]
    expect(drawn).toMatchObject({ writeOnly: true, required: false, control: 'password' })
    expect(drawn?.description).toBeDefined()
  })

  test('a field the reader reads, and one of a form stamped with none, stay as resolved', () => {
    expect(drawnFor(offered)[0]).toEqual(defOf('plot'))
    expect(drawnFor(undefined)[1]).toEqual(defOf('word_left'))
  })
})

const helperOf = (record: Readonly<Record<string, unknown>>, description?: string) =>
  withWriteOnlyControls([{ ...defOf('gate_code'), ...(description && { description }) }], {
    table: plots,
    record,
    context: {},
  })[0]

describe('withWriteOnlyControls — whether a value is set', () => {
  test('a form holding its record says it from the flag, and carries no other word', () => {
    const set = helperOf({ id: 1, _writeOnly: { gate_code: true } })
    expect(set?.description).toBe('Set')
    expect(set?.presence).toBeUndefined()
    expect(helperOf({ id: 1, _writeOnly: { gate_code: false } })?.description).toBe('Not set')
    expect(helperOf({ id: 1 })?.description).toBeUndefined()
  })

  test('a form drawn before its record is known carries both helpers and says neither', () => {
    const waiting = helperOf({}, 'Four digits')
    expect(waiting?.description).toBe('Four digits')
    expect(waiting?.presence).toEqual({ set: 'Four digits (Set)', unset: 'Four digits (Not set)' })
    expect(helperOf({})?.description).toBeUndefined()
    expect(helperOf({})?.presence).toEqual({ set: 'Set', unset: 'Not set' })
  })
})
