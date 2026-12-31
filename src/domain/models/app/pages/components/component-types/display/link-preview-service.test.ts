/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  linkAddressesIn,
  linkAddressesOfRecord,
  linkPreviewFieldsOf,
  normalizeLinkAddress,
  parsePreviewHead,
} from './link-preview-service'

describe('normalizeLinkAddress', () => {
  test('one page, three spellings, one address', () => {
    const plain = normalizeLinkAddress('https://news.example.com/a?b=1')
    expect(normalizeLinkAddress('https://NEWS.Example.com:443/a?b=1#top')).toBe(plain)
    expect(normalizeLinkAddress('HTTPS://news.example.com/a?b=1#comments')).toBe(plain)
    expect(plain).toBe('https://news.example.com/a?b=1')
  })

  test('a port that is not the default is kept', () => {
    expect(normalizeLinkAddress('http://news.example.com:8080/')).toBe(
      'http://news.example.com:8080/'
    )
  })

  test('anything but http and https is not an address to read', () => {
    expect(normalizeLinkAddress('ftp://news.example.com/')).toBeUndefined()
    expect(normalizeLinkAddress('javascript:alert(1)')).toBeUndefined()
    expect(normalizeLinkAddress('not a url')).toBeUndefined()
  })
})

describe('linkAddressesIn', () => {
  test('finds the addresses of a sentence, without its closing punctuation', () => {
    expect(
      linkAddressesIn('Read this: https://news.example.com/a. And (https://other.example/b).')
    ).toEqual(['https://news.example.com/a', 'https://other.example/b'])
  })

  test('counts one address once, however it is spelled', () => {
    expect(linkAddressesIn('https://news.example.com/a https://NEWS.example.com/a#c')).toEqual([
      'https://news.example.com/a',
    ])
  })

  test('keeps at most five, and reads nothing from a value that is not text', () => {
    const many = Array.from({ length: 8 }, (_, i) => `https://e${String(i)}.example/`).join(' ')
    expect(linkAddressesIn(many)).toHaveLength(5)
    expect(linkAddressesIn(42)).toEqual([])
    expect(linkAddressesIn(undefined)).toEqual([])
  })
})

describe('parsePreviewHead', () => {
  test('reads Open Graph first, decoded as text', () => {
    const head = parsePreviewHead(`<html><head><title>Fallback | Site</title>
      <meta property="og:title" content="Inside a &amp; workshop">
      <meta property="og:description" content='Forty books &#x2014; a week'>
      <meta property="og:site_name" content="Le Journal">
      <meta property="og:image" content="https://news.example.com/cover.png"></head></html>`)
    expect(head).toEqual({
      title: 'Inside a & workshop',
      description: 'Forty books — a week',
      siteName: 'Le Journal',
      image: 'https://news.example.com/cover.png',
    })
  })

  test('falls back to the title and the description meta, and caps each value', () => {
    const head = parsePreviewHead(
      `<title>${'x'.repeat(400)}</title><meta name="description" content="Plain">`
    )
    expect(head.title).toHaveLength(300)
    expect(head.description).toBe('Plain')
    expect(head.siteName).toBeUndefined()
    expect(head.image).toBeUndefined()
  })

  test('markup in a value stays text', () => {
    expect(
      parsePreviewHead('<meta property="og:title" content="&lt;script&gt;alert(1)&lt;/script&gt;">')
        .title
    ).toBe('<script>alert(1)</script>')
  })
})

const frame = (bubble: Record<string, unknown>) => ({
  type: 'message-scroller',
  dataSource: { table: 'messages' },
  children: [{ type: 'message', children: [{ type: 'bubble', ...bubble }] }],
})

describe('linkPreviewFieldsOf', () => {
  test('names the field a previewing bubble draws, under its frame table', () => {
    const app = {
      pages: [
        {
          components: [
            { type: 'section', children: [frame({ content: '$record.body', linkPreviews: true })] },
          ],
        },
      ],
    }
    expect(linkPreviewFieldsOf(app)).toEqual(new Map([['messages', ['body']]]))
  })

  test('a bubble without linkPreviews, or with literal text, names nothing', () => {
    const app = {
      pages: [
        {
          components: [
            frame({ content: '$record.body' }),
            frame({ content: 'Hello', linkPreviews: true }),
          ],
        },
      ],
    }
    expect(linkPreviewFieldsOf(app).size).toBe(0)
  })

  test('one page list is walked once: asking again answers the same map', () => {
    const app = {
      pages: [{ components: [frame({ content: '$record.body', linkPreviews: true })] }],
    }
    const first = linkPreviewFieldsOf(app)
    expect(linkPreviewFieldsOf(app)).toBe(first)
    expect(linkPreviewFieldsOf({ pages: app.pages })).toBe(first)
  })

  test('a new page list is read afresh, and no pages name nothing', () => {
    const before = {
      pages: [{ components: [frame({ content: '$record.body', linkPreviews: true })] }],
    }
    const after = {
      pages: [{ components: [frame({ content: '$record.note', linkPreviews: true })] }],
    }
    expect(linkPreviewFieldsOf(before)).toEqual(new Map([['messages', ['body']]]))
    expect(linkPreviewFieldsOf(after)).toEqual(new Map([['messages', ['note']]]))
    expect(linkPreviewFieldsOf({}).size).toBe(0)
  })

  test('linkAddressesOfRecord reads only the previewing fields', () => {
    expect(
      linkAddressesOfRecord(
        { body: 'see https://news.example.com/a', note: 'https://other.example/' },
        ['body']
      )
    ).toEqual(['https://news.example.com/a'])
  })
})
