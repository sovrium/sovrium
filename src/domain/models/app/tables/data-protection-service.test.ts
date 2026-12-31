/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  blockedValuesOf,
  findSensitiveSpans,
  holdsSensitiveValue,
  maskedEditsOf,
  maskRecordFields,
  maskSpans,
  maskValue,
  MAX_SCANNED_LENGTH,
  passesIbanCheck,
  passesLuhn,
  passesNirKey,
  refusesComputedOutput,
  withMaskedPageConditions,
  withoutMaskedEchoes,
  type ProtectedTable,
} from './data-protection-service'

const CARD = '4242 4242 4242 4242'

/** The four hostile shapes, `units` repetitions of each unit (of the rich text, a tenth). */
const hostileOf = (units: number): readonly string[] => [
  '٤'.repeat(units * 2),
  '４ '.repeat(units),
  '4\u200b'.repeat(units),
  '<p>4242 </p>&amp;'.repeat(units / 10),
]

describe('detectors', () => {
  test('a card number passes the Luhn check; an order reference does not', () => {
    expect(passesLuhn('4242424242424242')).toBe(true)
    expect(passesLuhn('4242424242424241')).toBe(false)
    expect(holdsSensitiveValue('card-number', `Card: ${CARD}.`)).toBe(true)
    expect(holdsSensitiveValue('card-number', 'Order 4242 4242 4242 4241')).toBe(false)
    expect(holdsSensitiveValue('card-number', '4242-4242-4242-4242')).toBe(true)
    expect(holdsSensitiveValue('card-number', 'Invoice 2026-11-10')).toBe(false)
  })

  test('an IBAN passes mod-97, with or without spaces', () => {
    expect(passesIbanCheck('FR1420041010050500013M02606')).toBe(true)
    expect(holdsSensitiveValue('iban', 'Pay to FR14 2004 1010 0505 0001 3M02 606 thanks')).toBe(
      true
    )
    // `00` is a check key no IBAN carries.
    expect(holdsSensitiveValue('iban', 'FR00 2004 1010 0505 0001 3M02 606')).toBe(false)
  })

  test('a French social-security number carries its key', () => {
    // Unassignable by construction: the birth month is 13, which nobody has.
    // The key arithmetic is right all the same, and it is all the detector reads.
    expect(passesNirKey('185137512345607')).toBe(true)
    expect(passesNirKey('185137512345608')).toBe(false)
    const key = 97 - Number(2_851_375_123_456n % 97n)
    const nir = `2851375123456${String(key).padStart(2, '0')}`
    expect(holdsSensitiveValue('fr-nir', `NIR ${nir}`)).toBe(true)
    // `00` is a key no number carries.
    expect(holdsSensitiveValue('fr-nir', '285137512345600')).toBe(false)
  })

  test('a US social-security number is written in its groups and is issuable', () => {
    // Published on a sample card and withdrawn: nobody holds it.
    expect(holdsSensitiveValue('us-ssn', 'SSN 078-05-1120')).toBe(true)
    expect(holdsSensitiveValue('us-ssn', 'SSN 000-45-6789')).toBe(false)
    expect(holdsSensitiveValue('us-ssn', '078051120')).toBe(false)
  })

  test('an email address and a phone number', () => {
    expect(findSensitiveSpans('email', 'write to bea@atelier.example now')).toEqual([
      { start: 9, end: 28 },
    ])
    expect(holdsSensitiveValue('email', 'meet @ noon')).toBe(false)
    expect(holdsSensitiveValue('phone', 'Call +33 6 39 98 56 78')).toBe(true)
    expect(holdsSensitiveValue('phone', 'Call 06 39 98 56 78')).toBe(true)
    expect(holdsSensitiveValue('phone', 'Year 2026')).toBe(false)
  })

  test('a text over the scan bound counts as a match, and a long text scans quickly', () => {
    expect(holdsSensitiveValue('card-number', '1'.repeat(MAX_SCANNED_LENGTH + 1))).toBe(true)
    const started = performance.now()
    const hostile = `${'1 '.repeat(40_000)}${'@'.repeat(10_000)}${'AA11 '.repeat(5000)}`
    for (const detector of ['card-number', 'iban', 'email', 'phone', 'fr-nir', 'us-ssn'] as const) {
      findSensitiveSpans(detector, hostile)
    }
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('masking', () => {
  test('every letter and digit but the last four is masked, separators kept', () => {
    expect(maskValue(CARD, ['card-number'])).toBe('•••• •••• •••• 4242')
    expect(maskValue(`Card ${CARD} on file`, ['card-number'])).toBe(
      'Card •••• •••• •••• 4242 on file'
    )
    expect(maskValue(42, ['card-number'])).toBe(42)
  })

  const table: ProtectedTable = {
    name: 'customers',
    fields: [
      { name: 'card', type: 'single-line-text' },
      { name: 'notes', type: 'long-text' },
      { name: 'contract', type: 'single-attachment' },
    ],
    dataProtection: [
      { detect: 'card-number', fields: ['card'], action: 'mask', revealTo: ['billing'] },
      { detect: 'card-number', fields: ['notes'], action: 'block' },
    ],
  }

  test('a reader revealTo lists, and an administrator, read the value whole', () => {
    const record = { card: CARD, notes: 'hello' }
    expect(maskRecordFields(table, record, { isAdmin: false, roles: ['assistant'] }).card).toBe(
      '•••• •••• •••• 4242'
    )
    expect(maskRecordFields(table, record, { isAdmin: false, roles: ['billing'] }).card).toBe(CARD)
    expect(maskRecordFields(table, record, { isAdmin: true, roles: [] }).card).toBe(CARD)
  })

  test('a block rule names the field and the detector, never the value', () => {
    expect(blockedValuesOf(table, { notes: `pay ${CARD}`, card: CARD })).toEqual([
      { field: 'notes', detector: 'card-number' },
    ])
  })

  test('a masked text sent back edited is refused, and the same text or a new value is not', () => {
    const reader = { isAdmin: false, roles: ['assistant'] }
    const stored = { card: CARD }
    expect(maskedEditsOf(table, { card: '•••• •••• •••• 4243' }, stored, reader)).toEqual([
      { field: 'card', detector: 'card-number' },
    ])
    expect(maskedEditsOf(table, { card: '•••• •••• •••• 4242' }, stored, reader)).toEqual([])
    expect(maskedEditsOf(table, { card: '5555 5555 5555 4444' }, stored, reader)).toEqual([])
    expect(
      maskedEditsOf(table, { card: '•••• •••• •••• 4243' }, stored, {
        isAdmin: false,
        roles: ['billing'],
      })
    ).toEqual([])
  })

  test('sending the masked text back keeps the stored value', () => {
    const reader = { isAdmin: false, roles: ['assistant'] }
    expect(
      withoutMaskedEchoes(
        table,
        { card: '•••• •••• •••• 4242', notes: 'x' },
        { card: CARD },
        reader
      )
    ).toEqual({ notes: 'x' })
    expect(withoutMaskedEchoes(table, { card: 'new value' }, { card: CARD }, reader)).toEqual({
      card: 'new value',
    })
  })
})

describe('values however they are written', () => {
  test('a card number is read through fullwidth and other scripts digits, spaces and tags', () => {
    for (const written of [
      '４２４２ ４２４２ ４２４２ ４２４２',
      '٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢',
      '4242\u00a04242\u00a04242\u00a04242',
      '4242\u200b4242\u200b4242\u200b4242',
      '4242  4242  4242  4242',
      '4242/4242/4242/4242',
    ]) {
      expect(holdsSensitiveValue('card-number', written)).toBe(true)
    }
    expect(holdsSensitiveValue('card-number', '４２４２ ４２４２ ４２４２ ４２４１')).toBe(false)
    expect(
      holdsSensitiveValue('card-number', '<p>Card: 4242 <strong>4242</strong> 4242 4242</p>', true)
    ).toBe(true)
  })

  test('a lowercase IBAN, a fullwidth at sign and a number sent as a number', () => {
    expect(holdsSensitiveValue('iban', 'fr76 3000 6000 0112 3456 7890 189')).toBe(true)
    expect(holdsSensitiveValue('email', 'Write to paul＠atelier-books.example')).toBe(true)
    expect(holdsSensitiveValue('card-number', 4_242_424_242_424_242)).toBe(true)
    expect(
      blockedValuesOf(
        {
          name: 't',
          fields: [{ name: 'n', type: 'long-text' }],
          dataProtection: [{ detect: 'card-number', action: 'block' }],
        },
        { n: 4_242_424_242_424_242 }
      )
    ).toEqual([{ field: 'n', detector: 'card-number' }])
  })

  test('spans are reported in UTF-16 units of the text as written', () => {
    expect(findSensitiveSpans('card-number', `🧾 ${CARD}`)).toEqual([{ start: 3, end: 22 }])
  })

  // Judged by how the scan GROWS, in CPU time, never by a wall-clock ceiling: a ceiling fails
  // on a loaded machine, and a quadratic scan fast enough passes it. CPU time barely moves
  // under load where the wall clock triples.
  test('a 100,000-character hostile value is scanned in linear time', () => {
    const detectors = ['card-number', 'iban', 'email', 'phone', 'fr-nir', 'us-ssn'] as const
    const scan = (values: readonly string[]): number => {
      const started = process.cpuUsage()
      values.forEach((hostile) =>
        detectors.forEach((detector) => findSensitiveSpans(detector, hostile, true))
      )
      const spent = process.cpuUsage(started)
      return spent.user + spent.system
    }
    // The full-size values are scanned to their end: a backtracking scan never returns.
    scan(hostileOf(50_000))
    // Four times the text costs about four times the time; a quadratic scan, sixteen.
    // Interleaved, the median of five: one slow or lucky round moves nothing.
    const small = hostileOf(2000)
    const large = hostileOf(8000)
    const rounds = Array.from({ length: 5 }, () => ({ small: scan(small), large: scan(large) }))
    const median = (size: 'small' | 'large'): number =>
      rounds.map((round) => round[size]).toSorted((a, b) => a - b)[2] ?? 0
    expect(median('large') / median('small')).toBeLessThan(8)
  }, 60_000)
})

describe('maskSpans', () => {
  test('takes UTF-16 offsets and masks the characters they span, a surrogate pair as one', () => {
    expect(maskSpans(`🧾 ${CARD}`, [{ start: 3, end: 22 }])).toBe('🧾 •••• •••• •••• 4242')
    expect(maskSpans('😀😀 1234567', [{ start: 0, end: 4 }])).toBe('😀😀 1234567')
  })

  test('a mask lands on the characters as written, fullwidth ones and rich text included', () => {
    expect(maskValue(`🧾 ${CARD}`, ['card-number'])).toBe('🧾 •••• •••• •••• 4242')
    expect(maskValue('４２４２ ４２４２ ４２４２ ４２４２', ['card-number'])).toBe(
      '•••• •••• •••• ４２４２'
    )
    expect(maskValue('<p>4242 <b>4242</b> 4242 4242</p>', ['card-number'], true)).toBe(
      '<p>•••• <b>••••</b> •••• 4242</p>'
    )
  })
})

describe('AI-compute output', () => {
  test('a block rule without fields covers an AI field, and a mask rule does not', () => {
    const requests: ProtectedTable = {
      name: 'requests',
      fields: [
        { name: 'question', type: 'long-text' },
        { name: 'reply', type: 'ai-generate' },
      ],
      dataProtection: [{ detect: 'card-number', action: 'block' }],
    }
    expect(refusesComputedOutput(requests)('reply', `Your card is ${CARD}.`)).toBe(true)
    expect(refusesComputedOutput(requests)('reply', 'We open at nine.')).toBe(false)
    expect(
      maskRecordFields(
        { ...requests, dataProtection: [{ detect: 'card-number', action: 'mask' }] },
        { reply: CARD },
        { isAdmin: false, roles: [] }
      ).reply
    ).toBe(CARD)
  })
})

describe('withMaskedPageConditions', () => {
  const masked = new Set(['card'])
  type Condition = { readonly field: string; readonly operator: string; readonly value?: unknown }

  test('a comparison of a masked field becomes the condition no row matches', () => {
    expect(
      withMaskedPageConditions<Condition>(
        [
          { field: 'card', operator: 'startsWith', value: '4242' },
          { field: 'company', operator: 'contains', value: 'Morel' },
        ],
        masked
      )
    ).toEqual([
      { field: 'card', operator: 'in', value: [] },
      { field: 'company', operator: 'contains', value: 'Morel' },
    ])
  })

  test('an emptiness test on a masked field is kept', () => {
    const conditions = [{ field: 'card', operator: 'isEmpty' }]
    expect(withMaskedPageConditions(conditions, masked)).toEqual(conditions)
  })

  test('no masked field leaves the conditions as they are', () => {
    const conditions = [{ field: 'card', operator: 'eq', value: CARD }]
    expect(withMaskedPageConditions(conditions, undefined)).toBe(conditions)
    expect(withMaskedPageConditions(conditions, new Set())).toBe(conditions)
  })
})
