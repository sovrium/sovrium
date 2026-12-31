/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { destinationOf, isLoneReference } from './record-destination'
import type { EndpointFill } from './endpoint-value'

/** A fill reading `$record.<field>` off `record`, each value through the encoder it is handed. */
const from =
  (record: Readonly<Record<string, string>>): EndpointFill =>
  (part, encode) =>
    part.replace(/\$record\.(\w+)/g, (_token, field: string) => encode(record[field] ?? ''))

const to = (template: string, record: Readonly<Record<string, string>> = {}, site?: string) =>
  destinationOf(template, from(record), site === undefined ? {} : { site })

describe('isLoneReference', () => {
  test('is one reference and nothing else', () => {
    expect(isLoneReference('$record.website')).toBe(true)
    expect(isLoneReference('  $record.website ')).toBe(true)
    expect(isLoneReference('/$record.website')).toBe(false)
    expect(isLoneReference('$record.a|$record.b')).toBe(false)
    expect(isLoneReference('$record.a.b')).toBe(false)
    expect(isLoneReference('mailto:$record.email')).toBe(false)
  })
})

describe('destinationOf: a value inside an address the config writes', () => {
  test('is one segment of the path', () => {
    expect(to('/customers/$record.slug', { slug: 'acme' })).toEqual({ href: '/customers/acme' })
    expect(to('/sheets/$record.id', { id: 'turin 2026' })).toEqual({ href: '/sheets/turin%202026' })
  })

  test('is one value of the query', () => {
    expect(to('/c?ref=$record.code', { code: 'Martin & fils' })).toEqual({
      href: '/c?ref=Martin%20%26%20fils',
    })
  })

  test.each([['fairs/autumn'], ['a\\b'], ['a?b'], ['a#b'], ['.'], ['..'], ['%2e%2e'], ['']])(
    'builds no address from the path value %p',
    (value) => {
      expect(to('/docs/$record.path', { path: value })).toBeUndefined()
    }
  )

  test('stays on the site the config wrote, in the same tab', () => {
    expect(to('https://docs.example.com/d/$record.id', { id: '9XyZ' })).toEqual({
      href: 'https://docs.example.com/d/9XyZ',
    })
    expect(to('https://docs.example.com/d/$record.id', { id: 'a/b' })).toBeUndefined()
  })

  test('never lets a value name the site', () => {
    expect(to('https://$record.host/x', { host: 'elsewhere.example' })).toBeUndefined()
    expect(to('//$record.host/x', { host: 'elsewhere.example' })).toBeUndefined()
    expect(to('$record.scheme://docs.example.com', { scheme: 'https' })).toBeUndefined()
  })

  test('keeps the folders of a stored file key', () => {
    expect(to('/api/buckets/docs/files/$record.key', { key: 'invoices/2026/a b.pdf' })).toEqual({
      href: '/api/buckets/docs/files/invoices/2026/a%20b.pdf',
    })
    expect(to('/api/buckets/docs/files/$record.key', { key: '../secrets' })).toBeUndefined()
  })

  test('follows an address the config wrote whole, and no relative one', () => {
    expect(to('/dashboard')).toEqual({ href: '/dashboard' })
    expect(to('https://example.com/x')).toEqual({ href: 'https://example.com/x' })
    expect(to('dashboard')).toBeUndefined()
    expect(to('javascript:alert(1)')).toBeUndefined()
  })
})

describe('destinationOf: a record that holds the whole address', () => {
  test('follows a page of the app in place', () => {
    expect(to('$record.to', { to: '/campaigns?kept=1' })).toEqual({ href: '/campaigns?kept=1' })
    expect(to('$record.to', { to: '/docs/guides/setup' })).toEqual({ href: '/docs/guides/setup' })
  })

  test('follows a stored file of the app', () => {
    expect(to('$record.to', { to: '/api/buckets/docs/files/invoices/a.pdf' })).toEqual({
      href: '/api/buckets/docs/files/invoices/a.pdf',
    })
  })

  test.each([
    ['/api/tables/campaigns/records'],
    ['/api'],
    ['/api/auth/sign-out'],
    ['/%61pi/tables/campaigns/records'],
    ['/%2561pi/tables/campaigns/records'],
    ['/x/../api/tables/campaigns/records'],
    ['/api/buckets/docs/files/'],
    ['/api/buckets/docs/files/%252e%252e/x'],
    ['/api/buckets/docs'],
    ['/assets/app.js'],
  ])('does not follow %p, an address of the app that is no page', (value) => {
    expect(to('$record.to', { to: value })).toBeUndefined()
  })

  test('opens an address on another site apart from the app', () => {
    expect(to('$record.to', { to: 'https://suppliers.example.com/orders' })).toEqual({
      href: 'https://suppliers.example.com/orders',
      apart: true,
    })
    expect(to('$record.to', { to: 'http://suppliers.example.com' })).toEqual({
      href: 'http://suppliers.example.com/',
      apart: true,
    })
  })

  test('reads an address written with this site as the path it names', () => {
    const site = 'https://app.example.com'
    expect(to('$record.to', { to: `${site}/campaigns` }, site)).toEqual({ href: '/campaigns' })
    expect(to('$record.to', { to: site }, site)).toEqual({ href: '/' })
    expect(to('$record.to', { to: `${site}/api/tables/x/records` }, site)).toBeUndefined()
    expect(to('$record.to', { to: 'https://app.example.com.elsewhere.test/a' }, site)).toEqual({
      href: 'https://app.example.com.elsewhere.test/a',
      apart: true,
    })
  })

  test.each([
    ['javascript:alert(1)'],
    ['data:text/html,x'],
    ['mailto:help@example.com'],
    ['tel:+33199001234'],
    ['//elsewhere.example/x'],
    ['/\\elsewhere.example/x'],
    ['https://user:secret@elsewhere.example/'],
    ['projects/p1'],
    [''],
  ])('does not follow %p', (value) => {
    expect(to('$record.to', { to: value })).toBeUndefined()
  })
})

describe('destinationOf: a scheme the config writes', () => {
  test('writes to the one address the value holds', () => {
    expect(to('mailto:$record.email', { email: 'ines.moreau@example.com' })).toEqual({
      href: 'mailto:ines.moreau%40example.com',
    })
  })

  test('keeps a subject, a copy or a second recipient inside the one address', () => {
    expect(to('mailto:$record.email', { email: 'hugo@example.com?subject=Hello' })).toEqual({
      href: 'mailto:hugo%40example.com%3Fsubject%3DHello',
    })
    expect(to('mailto:$record.email', { email: 'a@example.com,b@example.com' })).toEqual({
      href: 'mailto:a%40example.com%2Cb%40example.com',
    })
    expect(to('mailto:$record.email', { email: 'a@example.com&cc=b@example.com' })).toEqual({
      href: 'mailto:a%40example.com%26cc%3Db%40example.com',
    })
  })

  test('keeps a subject the config writes, its value one value', () => {
    expect(
      to('mailto:$record.email?subject=$record.topic', { email: 'a@example.com', topic: 'A&b=c' })
    ).toEqual({ href: 'mailto:a%40example.com?subject=A%26b%3Dc' })
  })

  test('encodes the plain words the config writes after the address', () => {
    expect(
      to('mailto:$record.email?subject=Follow up&body=Merci%20pour votre réponse', {
        email: 'ines.moreau@example.com',
      })
    ).toEqual({
      href: 'mailto:ines.moreau%40example.com?subject=Follow%20up&body=Merci%20pour%20votre%20r%C3%A9ponse',
    })
  })

  test('keeps what the config already encoded, never encoding it twice', () => {
    expect(to('mailto:help@example.com?subject=Follow%20up%C3%A9', {})).toEqual({
      href: 'mailto:help@example.com?subject=Follow%20up%C3%A9',
    })
    expect(to('mailto:help@example.com?subject=100% sure&body=%zz', {})).toEqual({
      href: 'mailto:help@example.com?subject=100%25%20sure&body=%25zz',
    })
  })

  test('encodes a quote, an angle bracket and a backslash the config writes', () => {
    expect(to('mailto:help@example.com?subject="a" <b> \\ c', {})).toEqual({
      href: 'mailto:help@example.com?subject=%22a%22%20%3Cb%3E%20%5C%20c',
    })
    expect(to('mailto:$record.email?subject=😀', { email: 'a@b.c' })).toEqual({
      href: 'mailto:a%40b.c?subject=%F0%9F%98%80',
    })
  })

  test('leaves the marks of an address their meaning', () => {
    expect(
      to('mailto:a@example.com,b@example.com?cc=c@example.com;d@example.com&subject=x', {})
    ).toEqual({
      href: 'mailto:a@example.com,b@example.com?cc=c@example.com;d@example.com&subject=x',
    })
  })

  test('encodes plain words in front of a value and around a phone number', () => {
    expect(to('mailto:Hélène $record.email', { email: 'h@example.com' })).toEqual({
      href: 'mailto:H%C3%A9l%C3%A8ne%20h%40example.com',
    })
    expect(to('tel:+33 $record.phone', { phone: '6 12' })).toEqual({ href: 'tel:+33%206%2012' })
  })

  test('keeps a value one value beside plain words: it adds no header', () => {
    expect(
      to('mailto:$record.email?subject=Follow up $record.topic', {
        email: 'a@example.com?bcc=spy@example.com',
        topic: 'x&bcc=spy@example.com#top é',
      })
    ).toEqual({
      href: 'mailto:a%40example.com%3Fbcc%3Dspy%40example.com?subject=Follow%20up%20x%26bcc%3Dspy%40example.com%23top%20%C3%A9',
    })
  })

  test('follows no address in which the config writes a fragment mark', () => {
    expect(to('mailto:$record.email?subject=Hello#top', { email: 'a@b.c' })).toBeUndefined()
    expect(to('tel:#31#$record.phone', { phone: '0123' })).toBeUndefined()
  })

  test('follows no address in which the config writes a control character', () => {
    expect(to('mailto:$record.email?subject=Hello\nBcc: x', { email: 'a@b.c' })).toBeUndefined()
    expect(to('mailto:$record.email?subject=a\tb', { email: 'a@b.c' })).toBeUndefined()
    expect(to('mailto:$record.email?subject=a\u0000b', { email: 'a@b.c' })).toBeUndefined()
    expect(to('mailto:$record.email?subject=a\u007fb', { email: 'a@b.c' })).toBeUndefined()
  })

  test('calls the one number the value holds, keeping its country code', () => {
    expect(to('tel:$record.phone', { phone: '+33 1 23 45' })).toEqual({
      href: 'tel:+33%201%2023%2045',
    })
    expect(to('TEL:$record.phone', { phone: '0123' })).toEqual({ href: 'tel:0123' })
  })

  test('is no address when the value is empty', () => {
    expect(to('mailto:$record.email', {})).toBeUndefined()
  })

  test('is one of exactly two schemes', () => {
    expect(to('sms:$record.phone', { phone: '0123' })).toBeUndefined()
    expect(to('javascript:$record.code', { code: 'alert(1)' })).toBeUndefined()
    expect(to('$record.scheme:$record.email', { scheme: 'mailto', email: 'a@b.c' })).toBeUndefined()
  })

  test('is never the value a record holds', () => {
    expect(to('mailto:$record.email', { email: 'mailto:other@example.com' })).toEqual({
      href: 'mailto:mailto%3Aother%40example.com',
    })
  })
})
