/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { toSafeAssetUrl } from './asset-url-safety'
import { toSafeContactAddress } from './contact-address-safety'
import { destinationOf } from './record-destination'

/** The address the navigation rule builds from `template`, filled from `record`. */
const built = (template: string, record: Readonly<Record<string, string>>) =>
  destinationOf(template, (part, encode) =>
    part.replace(/\$record\.(\w+)/g, (_, field: string) => encode(record[field] ?? ''))
  )?.href

describe('toSafeContactAddress', () => {
  describe('returns a mail or phone address as it is written', () => {
    test.each([
      'mailto:help@example.com',
      'mailto:ines.moreau%40example.com',
      'mailto:a%40example.com?subject=A%26b%3Dc',
      'mailto:help@example.com?subject=Hello%20there&body=See%20you',
      "mailto:o'neil+tag@example.com",
      'tel:+33199001234',
      'tel:+33%201%2023%2045',
      'tel:0123',
      'tel:+1-201-555-0123;ext=42',
    ])('%j', (address) => {
      expect(toSafeContactAddress(address)).toBe(address)
    })
  })

  describe('admits no other scheme', () => {
    test.each([
      'https://example.com/',
      'http://example.com/',
      '/customers/1',
      'sms:+33199001234',
      'javascript:alert(1)',
      'data:text/html,hello',
      'file:///etc/hosts',
      'callto:help',
      'mailtoo:help@example.com',
      'telephone:0123',
      'mailto',
      'tel',
    ])('%j', (address) => {
      expect(toSafeContactAddress(address)).toBeUndefined()
    })
  })

  describe('wants the scheme written in lower case at the very start', () => {
    test.each([
      'MAILTO:help@example.com',
      'Tel:0123',
      ' mailto:help@example.com',
      '\tmailto:help@example.com',
      '\nmailto:help@example.com',
      '//mailto:help@example.com',
    ])('%j', (address) => {
      expect(toSafeContactAddress(address)).toBeUndefined()
    })
  })

  describe('wants an address after the scheme', () => {
    test.each(['mailto:', 'tel:', 'mailto:?subject=Hello', 'tel:?x=1'])('%j', (address) => {
      expect(toSafeContactAddress(address)).toBeUndefined()
    })
  })

  describe('refuses a character an address is not written with', () => {
    test.each([
      'mailto:help@example.com?subject=Hello there',
      'mailto:help@example.com ',
      'mailto:help@example.com\n',
      'mailto:help@exa\tmple.com',
      'mailto:help@example.com\u0000',
      'mailto:"help"@example.com',
      'mailto:<help@example.com>',
      'mailto:help\\@example.com',
      'mailto:help@example.com#top',
      'mailto:hélène@example.com',
      'mailto:help@example.com?subject=100%',
      'mailto:help@example.com?subject=%zz',
      'tel:0123`',
    ])('%j', (address) => {
      expect(toSafeContactAddress(address)).toBeUndefined()
    })
  })

  test('stays strict on plain words: only their encoded form is an address', () => {
    expect(toSafeContactAddress('mailto:a@example.com?subject=Follow up')).toBeUndefined()
    expect(toSafeContactAddress('mailto:a@example.com?subject=réponse')).toBeUndefined()
    expect(toSafeContactAddress('mailto:a@example.com?subject=Follow%20up')).toBe(
      'mailto:a@example.com?subject=Follow%20up'
    )
    expect(toSafeContactAddress('mailto:a@example.com?subject=r%C3%A9ponse')).toBe(
      'mailto:a@example.com?subject=r%C3%A9ponse'
    )
  })

  test('is handed nothing by the navigation rule for a fragment mark or a control character', () => {
    expect(built('mailto:$record.email?subject=a#b', { email: 'a@b.c' })).toBeUndefined()
    expect(built('mailto:$record.email?subject=a\nb', { email: 'a@b.c' })).toBeUndefined()
  })

  test('refuses anything that is not text', () => {
    expect(toSafeContactAddress(undefined)).toBeUndefined()
    expect(toSafeContactAddress(null)).toBeUndefined()
    expect(toSafeContactAddress(42)).toBeUndefined()
    expect(toSafeContactAddress(['mailto:help@example.com'])).toBeUndefined()
    expect(toSafeContactAddress({ href: 'mailto:help@example.com' })).toBeUndefined()
  })

  test('shares no address with the web check', () => {
    const addresses = [
      'mailto:help@example.com',
      'tel:+33199001234',
      'https://example.com/',
      '/customers/1',
    ]
    for (const address of addresses) {
      const web = toSafeAssetUrl(address) !== undefined
      const contact = toSafeContactAddress(address) !== undefined
      expect(web && contact).toBe(false)
    }
  })

  describe('admits the addresses the navigation rule builds behind a written scheme', () => {
    test.each([
      ['mailto:$record.email', { email: 'ines.moreau@example.com' }],
      ['mailto:$record.email', { email: 'hugo@example.com?subject=Hello' }],
      ['mailto:$record.email', { email: 'a@example.com,b@example.com' }],
      ['mailto:$record.email?subject=$record.topic', { email: 'a@example.com', topic: 'A&b=c' }],
      ['mailto:$record.email', { email: 'Hélène Dupont <h@example.com>' }],
      [
        'mailto:$record.email?subject=Follow up&body=Merci%20pour votre réponse',
        { email: 'ines.moreau@example.com' },
      ],
      ['mailto:$record.email?subject="a" <b> 100%', { email: 'a@example.com?bcc=x@example.com' }],
      ['tel:+33 $record.phone', { phone: '6 12' }],
      ['tel:$record.phone', { phone: '+33 1 23 45' }],
      ['tel:$record.phone', { phone: '0123' }],
    ])('%j filled from %j', (template, record) => {
      const href = built(template, record)
      expect(href).toBeDefined()
      expect(toSafeContactAddress(href)).toBe(href)
    })
  })
})
