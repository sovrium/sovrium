/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REFUSED_ACTION_URL } from './action-address-pin'
import {
  fillActionUrl,
  fillKeyedEntry,
  isRequestAddressKey,
  mapStringsFillingAddresses,
} from './action-url'
import { REFUSED_ENDPOINT, type EndpointFill } from './endpoint-value'

/** Fills every `$v` with `value`, through the encoder it is handed. */
const fillToken =
  (value: string): EndpointFill =>
  (part, encode) =>
    part.replaceAll('$v', () => encode(value))

const fillRecord =
  (value: string): EndpointFill =>
  (part, encode) =>
    part.replaceAll('$record.v', () => encode(value))

describe('fillActionUrl — a value filled into a path is one segment', () => {
  test.each([
    ['7', '/api/tables/docs/records/7'],
    ['report.final', '/api/tables/docs/records/report.final'],
    ['v1.2', '/api/tables/docs/records/v1.2'],
    ['my-doc_2', '/api/tables/docs/records/my-doc_2'],
    ['ada@example.com', '/api/tables/docs/records/ada%40example.com'],
    [
      '3f2b8c1e-9a4d-4c7b-8e21-0d5f6a7b8c9d',
      '/api/tables/docs/records/3f2b8c1e-9a4d-4c7b-8e21-0d5f6a7b8c9d',
    ],
    ['résumé', '/api/tables/docs/records/r%C3%A9sum%C3%A9'],
    ['two words', '/api/tables/docs/records/two%20words'],
    ['50%', '/api/tables/docs/records/50%25'],
  ])('%p stays one segment', (value, expected) => {
    expect(fillActionUrl('/api/tables/docs/records/$v', fillToken(value))).toBe(expected)
  })

  test.each(['a/b', '../other', '..', '.', 'a\\b', 'a?x=1', 'a#b', '', '%2e%2e', '5/restore'])(
    '%p is refused',
    (value) => {
      expect(fillActionUrl('/api/tables/docs/records/$v', fillToken(value))).toBeUndefined()
      expect(fillActionUrl('/api/tables/docs/records/$v/restore', fillToken(value))).toBeUndefined()
    }
  )
})

describe('fillActionUrl — a value filled into a query is one query value', () => {
  test('its separators are encoded with it', () => {
    expect(fillActionUrl('/api/search?q=$v&limit=5', fillToken('a b&c=d#e/f?g'))).toBe(
      '/api/search?q=a%20b%26c%3Dd%23e%2Ff%3Fg&limit=5'
    )
  })
})

describe('fillActionUrl — the request goes where the config wrote', () => {
  test('a site the config writes out is kept, its values filled as on any path', () => {
    expect(fillActionUrl('https://hooks.example.com/x?id=$v', fillToken('a&b'))).toBe(
      'https://hooks.example.com/x?id=a%26b'
    )
    expect(fillActionUrl('https://hooks.example.com/x/$v', fillToken('a/b'))).toBeUndefined()
  })

  test.each(['https://$v/x', '//$v/x', '$v://hooks.example.com', 'https://hooks.$v/x'])(
    'a site taken from a value is refused: %p',
    (template) => {
      expect(fillActionUrl(template, fillToken('elsewhere.example'))).toBeUndefined()
    }
  )

  test('a value cannot become the site of an address it starts', () => {
    expect(fillActionUrl('$v', fillToken('https://elsewhere.example/x'))).toBeUndefined()
    expect(fillActionUrl('$v/x', fillToken('https:'))).toBe('https%3A/x')
  })

  test('an address with nothing to fill is sent as written', () => {
    expect(fillActionUrl('/api/auth/admin/ban-user', fillToken('x'))).toBe(
      '/api/auth/admin/ban-user'
    )
    expect(fillActionUrl('https://hooks.example.com/x', fillToken('x'))).toBe(
      'https://hooks.example.com/x'
    )
  })

  test('an address already refused stays refused', () => {
    expect(fillActionUrl(REFUSED_ACTION_URL, fillToken('x'))).toBeUndefined()
  })

  test('a token the fill leaves for a later pass keeps the address', () => {
    expect(fillActionUrl('/api/buckets/$v/sign/$record.id', fillToken('media'))).toBe(
      '/api/buckets/media/sign/$record.id'
    )
  })
})

describe("fillActionUrl — a stored file's key names a file of its bucket", () => {
  const template = '/api/buckets/media/files/$v'

  test.each([
    ['logo.png', '/api/buckets/media/files/logo.png'],
    ['invoices/2026/a b.pdf', '/api/buckets/media/files/invoices/2026/a%20b.pdf'],
    ['8f3a-report #2?.pdf', '/api/buckets/media/files/8f3a-report%20%232%3F.pdf'],
  ])('%p is addressed whole', (key, expected) => {
    expect(fillActionUrl(template, fillToken(key))).toBe(expected)
  })

  test.each([
    '',
    '/logo.png',
    'a//b',
    'a/../b',
    '..',
    '../other/files/x',
    'a/./b',
    'a/',
    '%2e%2e/x',
  ])('%p is refused', (key) => {
    expect(fillActionUrl(template, fillToken(key))).toBeUndefined()
  })

  test('the bucket is one segment, and a query keeps its place', () => {
    expect(fillActionUrl('/api/buckets/$v/files/a.png', fillToken('x/y'))).toBeUndefined()
    expect(fillActionUrl('/api/buckets/media/files/$v?download=1', fillToken('a/b.png'))).toBe(
      '/api/buckets/media/files/a/b.png?download=1'
    )
  })

  test('a key is only read that way in the last part of that address', () => {
    expect(fillActionUrl('/api/buckets/media/sign/$v', fillToken('a/b'))).toBeUndefined()
    expect(fillActionUrl('/api/buckets/media/files/$v/versions', fillToken('a/b'))).toBeUndefined()
  })
})

describe('isRequestAddressKey', () => {
  test('names the url of a fetch action that requests it', () => {
    expect(isRequestAddressKey({ type: 'fetch', url: '/x' }, 'url')).toBe(true)
    expect(isRequestAddressKey({ type: 'fetch', mode: 'download', url: '/x' }, 'url')).toBe(true)
    expect(isRequestAddressKey({ type: 'fetch', mode: 'oauth', url: '/x' }, 'url')).toBe(true)
  })

  test('names the address a toast action posts to, in every slot that carries one', () => {
    expect(isRequestAddressKey({ type: 'toast', actionUrl: '/x' }, 'actionUrl')).toBe(true)
    expect(isRequestAddressKey({ status: {}, actionUrl: '/x' }, 'actionUrl')).toBe(true)
    expect(isRequestAddressKey({ actionUrl: '/x' }, 'actionUrl')).toBe(true)
  })

  test("names an upload's destination, written as an address or as an action", () => {
    expect(isRequestAddressKey({ type: 'file-upload', uploadAction: '/x' }, 'uploadAction')).toBe(
      true
    )
    expect(isRequestAddressKey({ url: '/x' }, 'url', 'uploadAction')).toBe(true)
    expect(
      isRequestAddressKey({ type: 'fetch', mode: 'navigate', url: '/x' }, 'url', 'uploadAction')
    ).toBe(true)
  })

  test("names the url of a form's own submit", () => {
    expect(isRequestAddressKey({ url: '/x', method: 'POST' }, 'url', 'endpoint')).toBe(true)
  })

  test('leaves a navigation, and a url of any other shape, alone', () => {
    expect(isRequestAddressKey({ type: 'fetch', mode: 'navigate', url: '/x' }, 'url')).toBe(false)
    expect(isRequestAddressKey({ type: 'article', url: '/x' }, 'url')).toBe(false)
    expect(isRequestAddressKey({ type: 'fetch', url: '/x' }, 'filename')).toBe(false)
    expect(isRequestAddressKey({ url: '/x' }, 'url', 'openGraph')).toBe(false)
    expect(isRequestAddressKey({ url: '/x' }, 'url')).toBe(false)
  })
})

describe('mapStringsFillingAddresses', () => {
  const fill = fillToken('a/b')

  test('fills a request address as one value and every other string as text', () => {
    expect(
      mapStringsFillingAddresses(
        {
          type: 'fetch',
          method: 'DELETE',
          url: '/api/tables/docs/records/$v',
          body: { note: 'about $v' },
          onSuccess: { type: 'toast', message: '$v removed', actionUrl: '/api/undo/$v' },
        },
        fill
      )
    ).toEqual({
      type: 'fetch',
      method: 'DELETE',
      url: REFUSED_ACTION_URL,
      body: { note: 'about a/b' },
      onSuccess: { type: 'toast', message: 'a/b removed', actionUrl: REFUSED_ACTION_URL },
    })
  })

  test('reaches an action at any depth, and still fills an endpoint as one value', () => {
    expect(
      mapStringsFillingAddresses(
        {
          rows: [{ action: { type: 'fetch', url: '/api/x/$v/run' } }],
          source: { endpoint: '/api/admin/x/$v' },
        },
        fillToken('7')
      )
    ).toEqual({
      rows: [{ action: { type: 'fetch', url: '/api/x/7/run' } }],
      source: { endpoint: '/api/admin/x/7' },
    })
    expect(mapStringsFillingAddresses({ endpoint: '/api/admin/x/$v' }, fill)).toEqual({
      endpoint: REFUSED_ENDPOINT,
    })
  })

  test('a navigation is filled under the navigation rule, and says when it opens apart', () => {
    const open = { type: 'fetch', mode: 'navigate', url: '$record.v' }
    expect(mapStringsFillingAddresses(open, fillRecord('https://partner.example/a/b'))).toEqual({
      ...open,
      url: 'https://partner.example/a/b',
      openInNewTab: true,
    })
    expect(mapStringsFillingAddresses(open, fillRecord('/campaigns?kept=1'))).toEqual({
      ...open,
      url: '/campaigns?kept=1',
    })
    expect(mapStringsFillingAddresses(open, fillRecord('/api/tables/x/records'))).toEqual({
      ...open,
      url: REFUSED_ACTION_URL,
    })
    const written = { type: 'fetch', mode: 'navigate', url: '/sheets/$record.v' }
    expect(mapStringsFillingAddresses(written, fillRecord('turin 2026'))).toEqual({
      ...written,
      url: '/sheets/turin%202026',
    })
    expect(mapStringsFillingAddresses(written, fillRecord('a/b'))).toEqual({
      ...written,
      url: REFUSED_ACTION_URL,
    })
  })

  test('a navigation writes to the one address its value holds when the url writes the scheme', () => {
    const mail = { type: 'fetch', mode: 'navigate', url: 'mailto:$record.v' }
    expect(mapStringsFillingAddresses(mail, fillRecord('ines@example.com?cc=x@y.z'))).toEqual({
      ...mail,
      url: 'mailto:ines%40example.com%3Fcc%3Dx%40y.z',
    })
    const call = { type: 'fetch', mode: 'navigate', url: 'tel:$record.v' }
    expect(mapStringsFillingAddresses(call, fillRecord('+33 1 23'))).toEqual({
      ...call,
      url: 'tel:+33%201%2023',
    })
    // A record never chooses the scheme: held whole, it is no destination.
    const whole = { type: 'fetch', mode: 'navigate', url: '$record.v' }
    expect(mapStringsFillingAddresses(whole, fillRecord('mailto:ines@example.com'))).toEqual({
      ...whole,
      url: REFUSED_ACTION_URL,
    })
  })

  test('a navigation this pass fills nothing in is left as written', () => {
    const later = { type: 'fetch', mode: 'navigate', url: '$param.to' }
    expect(mapStringsFillingAddresses(later, fillToken('x'))).toEqual(later)
  })
})

describe('mapStringsFillingAddresses — every shape that carries a request address', () => {
  const fill = fillToken('a/b')
  const one = fillToken('7')

  test("a form's own submit, and the toast action beside it", () => {
    const form = {
      type: 'form',
      endpoint: {
        url: '/api/members/$v/ban',
        method: 'POST',
        onSuccess: { type: 'toast', message: 'Banned $v', actionUrl: '/api/members/$v/unban' },
      },
    }
    expect(mapStringsFillingAddresses(form, one)).toEqual({
      type: 'form',
      endpoint: {
        url: '/api/members/7/ban',
        method: 'POST',
        onSuccess: { type: 'toast', message: 'Banned 7', actionUrl: '/api/members/7/unban' },
      },
    })
    expect(mapStringsFillingAddresses(form, fill)).toEqual({
      type: 'form',
      endpoint: {
        url: REFUSED_ACTION_URL,
        method: 'POST',
        onSuccess: { type: 'toast', message: 'Banned a/b', actionUrl: REFUSED_ACTION_URL },
      },
    })
  })

  test("an upload's destination, as an address and as an action", () => {
    expect(
      mapStringsFillingAddresses(
        [
          { type: 'file-upload', uploadAction: '/api/buckets/$v/files' },
          { type: 'file-upload', uploadAction: { type: 'fetch', url: '/api/buckets/$v/files' } },
          { type: 'file-upload', uploadAction: { url: '/api/buckets/$v/files' } },
        ],
        fill
      )
    ).toEqual([
      { type: 'file-upload', uploadAction: REFUSED_ACTION_URL },
      { type: 'file-upload', uploadAction: { type: 'fetch', url: REFUSED_ACTION_URL } },
      { type: 'file-upload', uploadAction: { url: REFUSED_ACTION_URL } },
    ])
    expect(
      mapStringsFillingAddresses(
        { type: 'file-upload', uploadAction: '/api/buckets/$v/files' },
        one
      )
    ).toEqual({ type: 'file-upload', uploadAction: '/api/buckets/7/files' })
  })

  test('a failure slot that names no type, and an action in a list under a key', () => {
    expect(
      mapStringsFillingAddresses(
        {
          menuItems: [
            {
              action: {
                type: 'fetch',
                url: '/api/x/$v',
                onError: {
                  status: { target: 'note' },
                  actionLabel: 'Undo',
                  actionUrl: '/api/u/$v',
                },
              },
            },
          ],
        },
        fill
      )
    ).toEqual({
      menuItems: [
        {
          action: {
            type: 'fetch',
            url: REFUSED_ACTION_URL,
            onError: {
              status: { target: 'note' },
              actionLabel: 'Undo',
              actionUrl: REFUSED_ACTION_URL,
            },
          },
        },
      ],
    })
  })

  test('a url that is no request address is still text', () => {
    expect(
      mapStringsFillingAddresses({ openGraph: { url: 'https://x.example/$v' } }, fill)
    ).toEqual({ openGraph: { url: 'https://x.example/a/b' } })
  })
})

describe('fillKeyedEntry', () => {
  const fill = fillToken('a/b')

  test('tells a string entry by its key', () => {
    expect(fillKeyedEntry('actionUrl', '/api/undo/$v', fill)).toBe(REFUSED_ACTION_URL)
    expect(fillKeyedEntry('uploadAction', '/api/buckets/$v/files', fill)).toBe(REFUSED_ACTION_URL)
    expect(fillKeyedEntry('endpoint', '/api/admin/x/$v', fill)).toBe(REFUSED_ENDPOINT)
    expect(fillKeyedEntry('title', 'About $v', fill)).toBe('About a/b')
    expect(fillKeyedEntry('actionUrl', '/api/undo/$v', fillToken('7'))).toBe('/api/undo/7')
  })

  test('walks an object entry as the key it sits under', () => {
    expect(fillKeyedEntry('endpoint', { url: '/api/x/$v', method: 'POST' }, fill)).toEqual({
      url: REFUSED_ACTION_URL,
      method: 'POST',
    })
    expect(fillKeyedEntry('menu', [{ action: { type: 'fetch', url: '/api/x/$v' } }], fill)).toEqual(
      [{ action: { type: 'fetch', url: REFUSED_ACTION_URL } }]
    )
  })
})
