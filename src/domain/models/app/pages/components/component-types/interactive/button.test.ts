/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ButtonTypeLiteral, buttonFields } from './button'

describe('button', () => {
  test('ButtonTypeLiteral decodes "button"', () => {
    const decode = Schema.decodeUnknownSync(ButtonTypeLiteral)
    expect(decode('button')).toBe('button')
  })

  test('ButtonTypeLiteral rejects invalid value', () => {
    const decode = Schema.decodeUnknownSync(ButtonTypeLiteral)
    expect(() => decode('invalid')).toThrow()
  })

  test('decodes variant, size, loading, content and refuses an invalid variant', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(buttonFields))
    expect(decode({ variant: 'outline', size: 'lg', loading: true, content: 'Save' })).toEqual({
      variant: 'outline',
      size: 'lg',
      loading: true,
      content: 'Save',
    })
    expect(() => decode({ variant: 'primary' })).toThrow('at ["variant"]')
  })

  test('buttonFields contains expected keys', () => {
    expect('variant' in buttonFields).toBe(true)
    expect('size' in buttonFields).toBe(true)
    expect('loading' in buttonFields).toBe(true)
    expect('content' in buttonFields).toBe(true)
    expect('action' in buttonFields).toBe(true)
    expect('props' in buttonFields).toBe(true)
  })
})

describe('button disabledWhen and disabledReason', () => {
  test('decodes a per-record disabled predicate and its reason', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(buttonFields))
    expect(
      decode({
        label: 'Start a sprint',
        disabledWhen: { field: 'credit_balance', lt: 8 },
        disabledReason: '$t:credits.notEnough',
      })
    ).toMatchObject({
      disabledWhen: { field: 'credit_balance', lt: 8 },
      disabledReason: '$t:credits.notEnough',
    })
  })
})

describe('button editSelect', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(buttonFields))

  test('decodes a single-value picker with literal options', () => {
    expect(
      decode({
        label: 'Change stage',
        editSelect: {
          field: 'stage',
          label: 'Stage',
          options: [{ value: 'lead' }, { value: 'won', label: 'Won' }],
        },
        action: { type: 'navigate', path: '/deals' },
      })
    ).toMatchObject({
      editSelect: {
        field: 'stage',
        label: 'Stage',
        options: [{ value: 'lead' }, { value: 'won' }],
      },
    })
  })

  test('decodes a multiple picker whose options come from a source', () => {
    expect(
      decode({
        label: 'Change groups',
        editSelect: {
          field: 'groups',
          label: 'Groups',
          multiple: true,
          saveLabel: 'Save',
          optionsSource: {
            system: { endpoint: '/api/admin/groups', rowsKey: 'groups' },
            valueKey: 'name',
            labelKey: 'label',
          },
        },
      })
    ).toMatchObject({ editSelect: { field: 'groups', multiple: true, saveLabel: 'Save' } })
  })

  test('refuses a picker with no field or no label', () => {
    expect(() => decode({ editSelect: { label: 'Stage', options: [{ value: 'lead' }] } })).toThrow()
    expect(() => decode({ editSelect: { field: 'stage', options: [{ value: 'lead' }] } })).toThrow()
  })

  test('refuses an empty literal options list', () => {
    expect(() => decode({ editSelect: { field: 'stage', label: 'Stage', options: [] } })).toThrow()
  })
})

/** Decodes a button's own fields as boot does: an unknown key is an error. */
const decodeStrict = (input: unknown) =>
  Schema.decodeUnknownSync(Schema.Struct(buttonFields))(input, { onExcessProperty: 'error' })

describe('button hiddenWhenRead and disabledWhenRead', () => {
  test('decodes a button hidden while a named grid holds rows or is still loading', () => {
    const decoded = decodeStrict({
      content: 'Request erasure',
      hiddenWhenRead: { component: 'pending-erasures', state: ['loading', 'nonEmpty'] },
    })
    expect(decoded.hiddenWhenRead).toEqual({
      component: 'pending-erasures',
      state: ['loading', 'nonEmpty'],
    })
  })

  test('decodes a button disabled while the reads on a channel have failed, beside disabledWhen', () => {
    const decoded = decodeStrict({
      content: 'New record',
      disabledWhen: { field: 'status', eq: 'archived' },
      disabledWhenRead: { channel: 'quotes', state: 'failed' },
    })
    expect(decoded.disabledWhenRead).toEqual({ channel: 'quotes', state: 'failed' })
    expect(decoded.disabledWhen).toEqual({ field: 'status', eq: 'archived' })
  })

  test('refuses a read gate naming both a component and a channel, or an unknown state', () => {
    expect(() =>
      decodeStrict({
        disabledWhenRead: { component: 'quotes-grid', channel: 'quotes', state: 'failed' },
      })
    ).toThrow()
    expect(() =>
      decodeStrict({ hiddenWhenRead: { component: 'quotes-grid', state: 'pending' } })
    ).toThrow()
  })

  test('leaves both keys absent when not written', () => {
    const decoded = decodeStrict({ content: 'Save' })
    expect(decoded.hiddenWhenRead).toBeUndefined()
    expect(decoded.disabledWhenRead).toBeUndefined()
  })
})
