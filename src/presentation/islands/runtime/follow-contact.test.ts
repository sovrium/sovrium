/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { followContact } from './follow-contact'
import { followRecordAddress } from './request-address'

/**
 * A stand-in `window` on `https://app.example/contacts`, recording what the
 * followers ask of the browser. No page navigation takes the in-place request.
 */
const installRecordingWindow = (): string[] => {
  const calls: string[] = []
  const location = {
    href: 'https://app.example/contacts',
    origin: 'https://app.example',
    pathname: '/contacts',
    search: '',
    assign: (href: string) => {
      calls.push(`assign ${href}`)
    },
  }
  ;(globalThis as { window?: unknown }).window = {
    location,
    dispatchEvent: () => true,
    open: (href: string, target: string, features: string) => {
      calls.push(`open ${href} ${target} ${features}`)
    },
  }
  ;(globalThis as { location?: unknown }).location = location
  return calls
}

describe('a mail or a phone address', () => {
  let calls: string[] = []
  beforeEach(() => {
    calls = installRecordingWindow()
  })
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window
    delete (globalThis as { location?: unknown }).location
  })

  test('is handed to the reader as it is written', () => {
    expect(followContact('mailto:ines%40example.com')).toBe(true)
    expect(followContact('tel:+33199001234')).toBe(true)
    expect(calls).toEqual(['assign mailto:ines%40example.com', 'assign tel:+33199001234'])
  })

  test.each([
    undefined,
    '',
    '/contacts/1',
    'https://example.com/',
    'sms:+33199001234',
    'javascript:alert(1)',
    'MAILTO:ines@example.com',
    ' mailto:ines@example.com',
    'mailto:ines@example.com?subject=Hello there',
  ])('%j is handed nowhere', (address) => {
    expect(followContact(address)).toBe(false)
    expect(calls).toEqual([])
  })

  test('is handed nowhere without a browser', () => {
    delete (globalThis as { window?: unknown }).window
    expect(followContact('mailto:ines@example.com')).toBe(false)
  })

  describe('written by the config in front of a record value', () => {
    test('opens the mail program on the address the record holds', async () => {
      const followed = await followRecordAddress('mailto:$record.email', {
        email: 'ines.moreau@example.com',
      })
      expect(followed).toBe(true)
      expect(calls).toEqual(['assign mailto:ines.moreau%40example.com'])
    })

    test('opens the phone program on the number the record holds', async () => {
      expect(await followRecordAddress('tel:$record.phone', { phone: '+33 1 23 45' })).toBe(true)
      expect(calls).toEqual(['assign tel:+33%201%2023%2045'])
    })

    test('never opens a new tab, even where one is asked for', async () => {
      expect(
        await followRecordAddress('mailto:$record.email', { email: 'a@example.com' }, true)
      ).toBe(true)
      expect(calls).toEqual(['assign mailto:a%40example.com'])
    })

    test('keeps the value one address', async () => {
      await followRecordAddress('mailto:$record.email', {
        email: 'a@example.com?cc=b@example.com&subject=Hi',
      })
      expect(calls).toEqual(['assign mailto:a%40example.com%3Fcc%3Db%40example.com%26subject%3DHi'])
    })

    test('goes nowhere when the record holds no value', async () => {
      expect(await followRecordAddress('mailto:$record.email', {})).toBe(false)
      expect(calls).toEqual([])
    })
  })

  describe('held whole by a record', () => {
    test.each(['mailto:ines@example.com', 'tel:+33199001234'])(
      '%j is not followed',
      async (held) => {
        expect(await followRecordAddress('$record.contact', { contact: held })).toBe(false)
        expect(calls).toEqual([])
      }
    )
  })

  test('a web address is still followed in the browser', async () => {
    expect(await followRecordAddress('/contacts/$record.id', { id: 7 })).toBe(true)
    expect(await followRecordAddress('$record.site', { site: 'https://example.com/a' })).toBe(true)
    expect(calls).toEqual([
      'assign /contacts/7',
      'open https://example.com/a _blank noopener,noreferrer',
    ])
  })
})
