/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { BROWSER_STEP_VERBS, BrowserStepSchema } from './steps'

const decode = Schema.decodeUnknownSync(BrowserStepSchema)

describe('BrowserStepSchema', () => {
  test('accepts one step of every verb', () => {
    const steps = [
      { do: 'goto', url: 'https://portal.example.com/login' },
      { do: 'fill', target: { label: 'Email' }, value: '$env.PORTAL_EMAIL' },
      { do: 'click', target: { role: 'button', name: 'Sign in' } },
      { do: 'select', target: { label: 'Period' }, option: '{{trigger.data.period}}' },
      { do: 'check', target: { label: 'I certify this declaration is accurate' } },
      { do: 'upload', target: { label: 'Receipt' }, files: [{ step: 'renderReceipt' }] },
      { do: 'press', key: 'Enter' },
      { do: 'waitFor', url: '/dashboard' },
      { do: 'assert', target: { role: 'heading' }, text: 'Declaration received' },
      { do: 'extract', target: { text: 'Reference' }, as: 'reference', pattern: 'REF-(\\d+)' },
      { do: 'screenshot', name: 'filled-form', fullPage: true },
      { do: 'dismiss', target: { role: 'button', name: 'Accept all' } },
    ]
    expect(steps.map((step) => decode(step).do)).toEqual([...BROWSER_STEP_VERBS])
  })

  test('accepts the fields every step takes', () => {
    const step = decode({
      do: 'fill',
      target: { label: 'One-time code' },
      value: '{{totp $env.PORTAL_TOTP_SECRET}}',
      label: 'Second factor',
      optional: true,
      timeoutMs: 30_000,
    })
    expect(step.optional).toBe(true)
    expect(step.timeoutMs).toBe(30_000)
  })

  test('refuses an unknown verb', () => {
    expect(() => decode({ do: 'evaluate', script: 'document.cookie' })).toThrow()
  })

  test('refuses a step timeout outside 100–120000 ms', () => {
    expect(() => decode({ do: 'goto', url: 'https://a.example.com', timeoutMs: 50 })).toThrow()
    expect(() => decode({ do: 'goto', url: 'https://a.example.com', timeoutMs: 120_001 })).toThrow()
  })

  test('refuses a step that needs an element and names none', () => {
    expect(() => decode({ do: 'fill', value: 'x' })).toThrow()
    expect(() => decode({ do: 'click' })).toThrow()
  })

  describe('click', () => {
    test('accepts an irreversible click with a confirmation', () => {
      const step = decode({
        do: 'click',
        target: { role: 'button', name: 'Submit declaration' },
        irreversible: true,
        confirm: { message: 'Submit the declaration?', approvers: ['finance'], timeout: '5m' },
      })
      expect(step.do === 'click' && step.confirm?.timeout).toBe('5m')
    })

    test('refuses `confirm` on a click not marked irreversible', () => {
      expect(() =>
        decode({
          do: 'click',
          target: { role: 'button', name: 'Submit' },
          confirm: { message: 'Submit?' },
        })
      ).toThrow(/irreversible/)
    })

    test('refuses a confirmation timeout that is not a duration', () => {
      expect(() =>
        decode({
          do: 'click',
          target: { role: 'button', name: 'Submit' },
          irreversible: true,
          confirm: { message: 'Submit?', timeout: 'ten minutes' },
        })
      ).toThrow()
    })

    test('refuses an empty approver list', () => {
      expect(() =>
        decode({
          do: 'click',
          target: { role: 'button', name: 'Submit' },
          irreversible: true,
          confirm: { message: 'Submit?', approvers: [] },
        })
      ).toThrow()
    })
  })

  describe('waitFor and assert', () => {
    test('take exactly one of `target` and `url`', () => {
      expect(() => decode({ do: 'waitFor' })).toThrow(/exactly one/)
      expect(() => decode({ do: 'waitFor', target: { text: 'Saved' }, url: '/done' })).toThrow(
        /exactly one/
      )
      expect(() => decode({ do: 'assert' })).toThrow(/exactly one/)
      expect(() => decode({ do: 'assert', target: { text: 'x' }, url: '/x' })).toThrow(
        /exactly one/
      )
    })

    test('refuse `state` or `text` alongside `url`', () => {
      expect(() => decode({ do: 'waitFor', url: '/done', state: 'hidden' })).toThrow(
        /`state` requires `target`/
      )
      expect(() => decode({ do: 'assert', url: '/done', text: 'Saved' })).toThrow(
        /`text` requires `target`/
      )
    })

    test('accept waiting for an element to go away', () => {
      const step = decode({ do: 'waitFor', target: { testId: 'spinner' }, state: 'hidden' })
      expect(step.do === 'waitFor' && step.state).toBe('hidden')
    })
  })

  describe('extract', () => {
    test('accepts a list of rows read field by field', () => {
      const step = decode({
        do: 'extract',
        target: { role: 'row' },
        as: 'invoices',
        all: true,
        limit: 50,
        fields: { number: { role: 'cell', nth: 0 }, amount: { role: 'cell', nth: 2 } },
      })
      expect(step.do === 'extract' && Object.keys(step.fields ?? {})).toEqual(['number', 'amount'])
    })

    test('refuses `limit` without `all`', () => {
      expect(() =>
        decode({ do: 'extract', target: { role: 'row' }, as: 'rows', limit: 10 })
      ).toThrow(/`limit` requires `all: true`/)
    })

    test('refuses a pattern the pattern matcher does not read, naming the construct, and accepts a template', () => {
      expect(() =>
        decode({
          do: 'extract',
          target: { text: 'Ref' },
          as: 'reference',
          pattern: '(?<=REF-)\\d+',
        })
      ).toThrow(/\(\?< is not read by the pattern matcher/)
      expect(
        decode({ do: 'extract', target: { text: 'Ref' }, as: 'reference', pattern: '{{rule}}' })
      ).toBeDefined()
    })

    test('refuses a pattern that is not a regular expression', () => {
      expect(() =>
        decode({ do: 'extract', target: { text: 'Ref' }, as: 'reference', pattern: 'REF-(' })
      ).toThrow(/regular expression/)
    })

    test('refuses an output key that is not an identifier, and a limit above 1000', () => {
      expect(() =>
        decode({ do: 'extract', target: { text: 'Ref' }, as: 'the reference' })
      ).toThrow()
      expect(() =>
        decode({ do: 'extract', target: { role: 'row' }, as: 'rows', all: true, limit: 1001 })
      ).toThrow()
    })

    test('refuses a field locator that is itself invalid', () => {
      expect(() =>
        decode({
          do: 'extract',
          target: { role: 'row' },
          as: 'rows',
          all: true,
          fields: { amount: { role: 'cell', text: '€' } },
        })
      ).toThrow(/exactly one/)
    })
  })

  test('upload takes between one and ten files', () => {
    expect(() => decode({ do: 'upload', target: { label: 'Receipt' }, files: [] })).toThrow()
    expect(() =>
      decode({
        do: 'upload',
        target: { label: 'Receipt' },
        files: Array.from({ length: 11 }, (_, i) => `receipts/${String(i)}.pdf`),
      })
    ).toThrow()
  })

  test('screenshot names are file-safe', () => {
    expect(() => decode({ do: 'screenshot', name: '../etc/passwd' })).toThrow()
  })

  describe('heal', () => {
    test('takes heal on the six steps that act on or read one element', () => {
      for (const step of [
        { do: 'fill', target: { label: 'Amount (EUR)' }, value: '1250.40', heal: true },
        { do: 'click', target: { role: 'button', name: 'Next' }, heal: false },
        { do: 'select', target: { label: 'Period' }, option: '2026-09', heal: true },
        { do: 'check', target: { label: 'I certify this declaration is accurate' }, heal: true },
        { do: 'upload', target: { label: 'Receipt' }, files: ['receipts/2026-09.pdf'], heal: true },
        { do: 'extract', target: { testId: 'reference' }, as: 'reference', heal: true },
      ]) {
        expect(decode(step)).toMatchObject({ heal: step.heal })
      }
    })

    test('refuses heal: true on a click marked irreversible', () => {
      expect(() =>
        decode({
          do: 'click',
          target: { role: 'button', name: 'Submit declaration' },
          irreversible: true,
          heal: true,
        })
      ).toThrow(/irreversible/)
    })

    test('accepts heal: false on an irreversible click (it is never healed anyway)', () => {
      expect(
        decode({
          do: 'click',
          target: { role: 'button', name: 'Submit declaration' },
          irreversible: true,
          heal: false,
        })
      ).toMatchObject({ heal: false })
    })

    test('refuses heal: true on an optional step', () => {
      expect(() =>
        decode({
          do: 'fill',
          target: { label: 'Email' },
          value: '$env.PORTAL_EMAIL',
          optional: true,
          heal: true,
        })
      ).toThrow(/optional/)
    })

    test('drops heal from the checks: assert, waitFor and dismiss have no such key', () => {
      const decoded = decode({ do: 'assert', url: '/confirmation', heal: true }) as Record<
        string,
        unknown
      >
      expect(decoded['heal']).toBeUndefined()
    })
  })
})
