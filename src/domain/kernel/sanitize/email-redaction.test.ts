/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findEmailAddresses,
  firstEmailAddress,
  redactEmail,
  redactEmailAddresses,
} from './email-redaction'

describe('redactEmail', () => {
  test('keeps the first character and the domain, masks the rest of the mailbox', () => {
    expect(redactEmail('ada@example.com')).toBe('a•••@example.com')
    expect(redactEmail('x@example.com')).toBe('x•••@example.com')
  })

  test('never returns a string that is not an address as itself', () => {
    expect(redactEmail('')).toBe('•••')
    expect(redactEmail('no-at-sign')).toBe('•••')
    expect(redactEmail('@example.com')).toBe('•••')
    expect(redactEmail('ada@')).toBe('•••')
  })
})

describe('redactEmailAddresses', () => {
  test('masks the address a transport refusal names and keeps its status codes', () => {
    expect(
      redactEmailAddresses('550 5.1.1 <ada.lovelace@example.com>: Recipient address rejected')
    ).toBe('550 5.1.1 <a•••@example.com>: Recipient address rejected')
  })

  test('masks every address in the text, not only the first', () => {
    expect(
      redactEmailAddresses(
        'all recipients were rejected: bob@corp.test, carol+news@mail.example.org'
      )
    ).toBe('all recipients were rejected: b•••@corp.test, c•••@mail.example.org')
  })

  test('masks an address with no dot in its domain', () => {
    expect(redactEmailAddresses('RCPT TO:<root@localhost> refused')).toBe(
      'RCPT TO:<r•••@localhost> refused'
    )
  })

  test('masks an address with letters beyond ASCII', () => {
    expect(redactEmailAddresses('rejected: élodie@exemple.example')).toBe(
      'rejected: é•••@exemple.example'
    )
  })

  test('does not swallow the punctuation that ends a sentence', () => {
    expect(redactEmailAddresses('Mailbox full for dan@example.com.')).toBe(
      'Mailbox full for d•••@example.com.'
    )
  })

  test('leaves text with no address unchanged', () => {
    const text = '421 4.7.0 Try again later, closing connection (timeout after 30000ms)'
    expect(redactEmailAddresses(text)).toBe(text)
    expect(redactEmailAddresses('')).toBe('')
    expect(redactEmailAddresses('a lone @ sign and a trailing at@')).toBe(
      'a lone @ sign and a trailing at@'
    )
  })

  test('scans a long run of mailbox characters with no address without backtracking', () => {
    // Quadratic matching on 200k characters would blow the test timeout, so
    // finishing at all is the assertion: no wall-clock threshold to flake on.
    const text = 'a'.repeat(200_000)
    expect(redactEmailAddresses(text)).toBe(text)
  })
})

describe('findEmailAddresses', () => {
  test('finds every address with a dotted domain, in order', () => {
    expect(findEmailAddresses('write to ada@example.org or bob+x@mail.corp.test.')).toEqual([
      'ada@example.org',
      'bob+x@mail.corp.test',
    ])
  })

  test('finds an address with letters beyond ASCII', () => {
    expect(findEmailAddresses('contact: élodie@exemple.example')).toEqual([
      'élodie@exemple.example',
    ])
  })

  test('skips a single-label domain and text with no address', () => {
    expect(findEmailAddresses('root@localhost refused')).toEqual([])
    expect(findEmailAddresses('no address here, just @ and at@')).toEqual([])
    expect(findEmailAddresses('')).toEqual([])
  })
})

describe('firstEmailAddress', () => {
  test('returns the first address found, or undefined', () => {
    expect(firstEmailAddress('from root@localhost then ada@example.org, bob@x-io.example')).toBe(
      'ada@example.org'
    )
    expect(firstEmailAddress('nothing here')).toBeUndefined()
  })
})

/** The fastest of three runs of `work`, in milliseconds (one slow run is load, not cost). */
const fastestOfThree = (work: () => unknown): number =>
  Math.min(
    ...[0, 1, 2].map(() => {
      const started = performance.now()
      work()
      return performance.now() - started
    })
  )

describe('findEmailAddresses on a 1 MiB value', () => {
  test('answers within the one-second separation budget, whatever the run of characters', () => {
    for (const text of ['a'.repeat(1 << 20), `a@${'.'.repeat(1 << 20)}@`]) {
      expect(findEmailAddresses(text)).toEqual([])
      expect(fastestOfThree(() => findEmailAddresses(text))).toBeLessThan(1000)
    }
  })
})
