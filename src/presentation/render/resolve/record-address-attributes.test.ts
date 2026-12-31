/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  fillAddress,
  fillAuthorTag,
  fillTagAddresses,
  holdAddresses,
  holdPassedAddresses,
} from './record-address-attributes'

/** A record's values, filled into a template's `$record.<field>` tokens. */
const fillFrom =
  (record: Readonly<Record<string, string>>) =>
  (text: string): string =>
    text.replace(/\$record\.(\w+)/g, (_token, field: string) => record[field] ?? '')

const fill = fillFrom({
  site: 'https://ada.example/',
  script: 'javascript:alert(1)',
  page: 'data:text/html,<p>x</p>',
  slug: 'ada',
  wide: 'https://ada.example/w.avif',
})

/** What another pass made of `template`: every token filled, addresses unchecked. */
const naivelyFilled = (template: unknown): unknown =>
  JSON.parse(fill(JSON.stringify(template)).replace(/<p>x<\/p>/g, 'x')) as unknown

describe('holdAddresses', () => {
  test('keeps a web address the record begins, at any depth', () => {
    const template = { badges: [{ label: 'Site', href: '$record.site' }] }
    expect(holdAddresses(template, naivelyFilled(template), fill)).toEqual({
      badges: [{ label: 'Site', href: 'https://ada.example/' }],
    })
  })

  test('leaves out an address the record begins and the check refuses', () => {
    const template = {
      markers: [
        { label: 'one', href: '$record.script' },
        { label: 'two', src: '$record.page' },
      ],
    }
    expect(holdAddresses(template, naivelyFilled(template), fill)).toEqual({
      markers: [{ label: 'one' }, { label: 'two' }],
    })
  })

  test('fills an address the author begins, whatever the record holds', () => {
    const template = { link: { href: '/members/$record.slug' } }
    expect(holdAddresses(template, naivelyFilled(template), fill)).toEqual({
      link: { href: '/members/ada' },
    })
  })

  test('takes every other field as the other pass filled it', () => {
    const template = { url: '$record.script', endpoint: '/api/x', label: '$record.slug' }
    const filled = { url: 'kept as one value', endpoint: '/api/x', label: 'ada' }
    expect(holdAddresses(template, filled, fill)).toEqual(filled)
  })

  test('holds each image candidate on its own and keeps its descriptor', () => {
    const template = { image: { srcset: '$record.wide 2x, $record.script 1x' } }
    expect(holdAddresses(template, naivelyFilled(template), fill)).toEqual({
      image: { srcset: 'https://ada.example/w.avif 2x' },
    })
  })

  test('holds a click destination the record begins, the author-led one filled', () => {
    const template = {
      click: { navigate: '$record.script', openUrl: '$record.site' },
      other: { click: { navigate: '/members/$record.slug' } },
    }
    expect(holdAddresses(template, naivelyFilled(template), fill)).toEqual({
      click: { openUrl: 'https://ada.example/' },
      other: { click: { navigate: '/members/ada' } },
    })
  })

  test('answers a value that is not a list or an object as the other pass filled it', () => {
    expect(holdAddresses('$record.script', 'filled', fill)).toBe('filled')
    expect(holdAddresses({ href: '$record.script' }, 'filled', fill)).toBe('filled')
  })
})

describe('holdPassedAddresses', () => {
  const passed = new Set(['link', 'photo'])

  test('clears an address the template opens on a passed value the check refuses', () => {
    const held = holdPassedAddresses(
      { type: 'marker', href: '$link', props: { src: '$photo' } },
      { type: 'marker', href: 'javascript:alert(1)', props: { src: 'data:text/html,x' } },
      passed
    ) as Readonly<Record<string, unknown>>
    expect(held['href']).toBeUndefined()
    expect((held['props'] as Readonly<Record<string, unknown>>)['src']).toBeUndefined()
  })

  test('clears an address the template opens on a path into a passed value', () => {
    const held = holdPassedAddresses(
      { type: 'marker', href: '$link.url' },
      { type: 'marker', href: 'javascript:alert(1)' },
      passed
    ) as Readonly<Record<string, unknown>>
    expect(held['href']).toBeUndefined()
  })

  test('keeps an address the check admits, and one after the author text', () => {
    expect(
      holdPassedAddresses(
        { href: '$link', children: [{ props: { href: '/members/$link' } }] },
        { href: 'https://example.com/', children: [{ props: { href: '/members/ada' } }] },
        passed
      )
    ).toEqual({ href: 'https://example.com/', children: [{ props: { href: '/members/ada' } }] })
  })

  test('keeps an address opening on a value the placement does not pass', () => {
    const filled = { href: '$other' }
    expect(holdPassedAddresses({ href: '$other' }, filled, passed)).toBe(filled)
  })

  test('holds each candidate of a list on its own, its descriptor kept', () => {
    expect(
      holdPassedAddresses(
        { props: { srcset: '$photo 1x, $link 2x' } },
        { props: { srcset: 'https://cdn.example/a.webp 1x, javascript:x 2x' } },
        passed
      )
    ).toEqual({ props: { srcset: 'https://cdn.example/a.webp 1x' } })
  })
})

/** An attribute escape for the tag tests. */
const escapeQuotes = (value: string): string => value.replaceAll('"', '&quot;')

/** A fill writing `value` in place of `$param.step`. */
const fillStep =
  (value: string) =>
  (text: string): string =>
    text.replaceAll('$param.step', value)

/** The route pass's held namespace. */
const param = (namespace: string): boolean => namespace === 'param'

describe('fillAuthorTag', () => {
  const scopes = { record: { site: 'https://ada.example/', script: 'javascript:alert(1)' } }
  const escape = escapeQuotes

  test('holds each image candidate the record begins, keeping its descriptor', () => {
    expect(fillAuthorTag('<img srcset="$record.site 2x, $record.script 1x">', scopes, escape)).toBe(
      '<img srcset="https://ada.example/ 2x">'
    )
  })

  test('leaves a candidate list empty when the record begins only refused candidates', () => {
    expect(fillAuthorTag('<img srcset="$record.script 2x">', scopes, escape)).toBe(
      '<img srcset="">'
    )
  })

  test('holds an address the record begins past a quoted `>` the tag split takes for the end', () => {
    expect(fillAuthorTag('<a title="a>b" href="$record.script">', scopes, escape)).toBe(
      '<a title="a>b" href="">'
    )
  })

  test('fills the text between tags from the prose scopes, a tag from the stored ones', () => {
    const prose = { record: { site: 'Ada’s site', script: 'x' } }
    expect(fillAuthorTag('<a href="$record.site">$record.site</a>', scopes, escape, prose)).toBe(
      '<a href="https://ada.example/">Ada’s site</a>'
    )
  })

  test('fills a candidate list the author begins as before', () => {
    expect(fillAuthorTag('<img srcset="/img/$record.script 2x">', scopes, escape)).toBe(
      '<img srcset="/img/javascript:alert(1) 2x">'
    )
  })
})

describe('fillTagAddresses', () => {
  const pass = {
    fill: (text: string, encode?: (value: string) => string) =>
      text.replaceAll('$param.step', encode === undefined ? 'data:x,y' : encode('data:x,y')),
    held: (namespace: string) => namespace === 'param',
  }

  test('leaves empty an address a held namespace begins and the check refuses', () => {
    expect(fillTagAddresses('<a href="$param.step" title="$param.step">', pass, (v) => v)).toBe(
      '<a href="" title="data:x,y">'
    )
  })

  test('does not hold a namespace the pass does not name', () => {
    const other = { ...pass, held: (namespace: string) => namespace === 'record' }
    expect(fillTagAddresses('<a href="$param.step">', other, (v) => v)).toBe('<a href="data:x,y">')
  })
})

describe('fillAddress for a held namespace', () => {
  test('refuses another scheme and keeps a web address or a site path', () => {
    expect(fillAddress('href', '$param.step', fillStep('javascript:x()'), param)).toBeUndefined()
    expect(fillAddress('src', '$param.step', fillStep('/welcome'), param)).toBe('/welcome')
    expect(fillAddress('srcset', '$param.step 2x', fillStep('data:x,y'), param)).toBeUndefined()
  })

  test('leaves the record rule as it was when no namespace is named', () => {
    expect(fillAddress('href', '$param.step', fillStep('javascript:x()'))).toBe('javascript:x()')
  })
})
