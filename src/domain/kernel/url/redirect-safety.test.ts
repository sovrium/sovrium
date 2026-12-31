/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isSafeRedirectPath, toAllowedOriginAddress, toSafeRedirectPath } from './redirect-safety'

/** True when `value` holds a quote, angle bracket, space or ASCII control character. */
const hasRawUnsafeCharacter = (value: string): boolean =>
  [...value].some((char) => {
    const code = char.codePointAt(0) ?? 0
    return code <= 0x20 || code === 0x7f || char === '"' || char === '<' || char === '>'
  })

/** The same target reassembled from `pathname`, `search` and `hash`. */
const joinedParts = (value: string): string => {
  const url = new URL(value, 'https://sovrium.invalid/')
  return `${url.pathname}${url.search}${url.hash}`
}

describe('isSafeRedirectPath', () => {
  describe('accepts same-origin paths', () => {
    const accepted = [
      '/',
      '/home',
      '/a/b/c',
      '/users/42',
      '/projects?tab=members&page=2',
      '/docs#section',
      '/search?q=a+b',
      // A colon after the leading slash is a path segment, never a scheme.
      '/javascript:alert(1)',
      // Percent-encoded slashes stay encoded; they cannot form an authority.
      '/%2F/evil.example',
      // Non-ASCII path segments are ordinary paths.
      '/café/über',
    ]

    test.each(accepted)('accepts %j', (value) => {
      expect(isSafeRedirectPath(value)).toBe(true)
    })

    test('accepted values resolve to the same origin in a real browser base', () => {
      const base = 'https://app.example.com/dashboard'
      for (const value of accepted) {
        expect(new URL(value, base).origin).toBe('https://app.example.com')
      }
    })
  })

  describe('rejects targets that escape the origin', () => {
    // Each of these begins with a slash yet resolves to a different origin, so
    // it is refused.
    const slashLeadingEscapes = [
      '//evil.example',
      '//evil.example/path',
      '//user:pass@evil.example',
      String.raw`/\evil.example`,
      String.raw`/\\evil.example`,
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\t\t//evil.example',
    ]

    test.each(slashLeadingEscapes)('rejects %j', (value) => {
      expect(isSafeRedirectPath(value)).toBe(false)
    })

    test('every rejected slash-leading value would have passed startsWith("/")', () => {
      for (const value of slashLeadingEscapes) {
        expect(value.startsWith('/')).toBe(true)
      }
    })

    test('every rejected slash-leading value truly escapes a real browser base', () => {
      const base = 'https://app.example.com/dashboard'
      for (const value of slashLeadingEscapes) {
        expect(new URL(value, base).origin).not.toBe('https://app.example.com')
      }
    })
  })

  describe('rejects absolute and scheme-bearing values', () => {
    test.each([
      'http://evil.example',
      'https://evil.example/path',
      'https://app.example.com/same-host-but-absolute',
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'mailto:a@b.example',
      String.raw`\\evil.example`,
      'evil.example',
      'home',
      './home',
      '../home',
    ])('rejects %j', (value) => {
      expect(isSafeRedirectPath(value)).toBe(false)
    })
  })

  describe('rejects values with leading whitespace', () => {
    // Leading whitespace is stripped by the URL parser, so ' //evil.example'
    // would resolve cross-origin. The leading-slash requirement rejects it.
    test.each([' /home', ' //evil.example', '\t//evil.example', '\n/home'])(
      'rejects %j',
      (value) => {
        expect(isSafeRedirectPath(value)).toBe(false)
      }
    )
  })

  describe('rejects non-string and empty input', () => {
    test.each([
      ['undefined', undefined],
      ['null', undefined],
      ['empty string', ''],
      ['number', 42],
      ['object', { toString: () => '/home' }],
      ['array', ['/home']],
      ['boolean', true],
    ])('rejects %s', (_label, value) => {
      expect(isSafeRedirectPath(value)).toBe(false)
    })

    test('rejects null', () => {
      expect(isSafeRedirectPath(null)).toBe(false)
    })
  })

  test('narrows the type to string when it returns true', () => {
    const value: unknown = '/home'
    if (isSafeRedirectPath(value)) {
      // Compiles only because the predicate narrows `unknown` to `string`.
      expect(value.startsWith('/')).toBe(true)
    } else {
      throw new Error('expected /home to be a safe redirect path')
    }
  })
})

describe('toSafeRedirectPath', () => {
  describe('returns a path for every target the predicate accepts', () => {
    test.each([
      ['/', '/'],
      ['/home', '/home'],
      ['/a/b/c', '/a/b/c'],
      ['/users/42', '/users/42'],
      ['/projects?tab=members&page=2', '/projects?tab=members&page=2'],
      ['/docs#section', '/docs#section'],
      ['/search?q=a+b', '/search?q=a+b'],
      // A colon after the leading slash is a path segment, never a scheme.
      ['/javascript:alert(1)', '/javascript:alert(1)'],
      ['/%2F/evil.example', '/%2F/evil.example'],
    ])('%j round-trips to %j', (input, expected) => {
      expect(toSafeRedirectPath(input)).toBe(expected)
    })
  })

  test('percent-encodes non-ASCII — the recorded normalisation', () => {
    // The browser would encode this on navigation anyway and displays the
    // decoded form, so the change is invisible. Pinned so it is a decision
    // rather than a surprise.
    expect(toSafeRedirectPath('/café/über')).toBe('/caf%C3%A9/%C3%BCber')
  })

  test('resolves dot segments', () => {
    expect(toSafeRedirectPath('/a/../b')).toBe('/b')
  })

  test('refuses a dot segment whose resolved path would start with //', () => {
    // `/.//evil.example` stays on the origin as written, but its rebuilt form
    // `//evil.example` is protocol-relative: a Location header would leave the site.
    for (const value of [
      '/.//evil.example',
      '/./\\evil.example',
      '/a/..//evil.example',
      '/%2e//evil.example',
    ]) {
      expect(isSafeRedirectPath(value), value).toBe(false)
      expect(toSafeRedirectPath(value), value).toBeUndefined()
    }
    expect(toSafeRedirectPath('/a//b')).toBe('/a//b')
  })

  test('returns undefined for every target the predicate rejects', () => {
    const rejected: readonly unknown[] = [
      '//evil.example',
      String.raw`/\evil.example`,
      '/\t/evil.example',
      'http://evil.example',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      ' /home',
      'home',
      './home',
      '',
      undefined,
      null,
      42,
      ['/home'],
    ]
    for (const value of rejected) {
      expect(toSafeRedirectPath(value)).toBeUndefined()
    }
  })

  test('agrees with the predicate it delegates to', () => {
    const candidates: readonly unknown[] = [
      '/home',
      '/a?b=c#d',
      '//evil.example',
      'https://evil.example',
      'javascript:alert(1)',
      '',
      null,
      7,
    ]
    for (const value of candidates) {
      expect(toSafeRedirectPath(value) !== undefined).toBe(isSafeRedirectPath(value))
    }
  })

  test('anything it returns starts with a slash, so it cannot carry a scheme', () => {
    // The property a navigation sink relies on, and the one static analysis
    // cannot read off the type guard.
    const candidates = ['/', '/home', '/a/../b', '/café', '/javascript:alert(1)', '/x?y#z']
    for (const value of candidates) {
      const target = toSafeRedirectPath(value)
      expect(target).toBeDefined()
      expect(target?.startsWith('/')).toBe(true)
      expect(target?.includes(':')).toBe(value.includes(':'))
    }
  })

  describe('reads the parser serialisation, not a reassembly', () => {
    // The helper reads `href` rather than `pathname + search + hash` (see its
    // docblock for why). On every path below the two agree.
    const corpus = [
      '/',
      '/home',
      '/a/b/c',
      '/users/42',
      '/projects?tab=members&page=2',
      '/docs#section',
      '/search?q=a+b',
      '/javascript:alert(1)',
      '/%2F/evil.example',
      '/café/über',
      '/a/../b',
      '/x?y#z',
      '/a?q=1&q=2#frag?with=query',
      '/a b?c d#e f',
    ]

    test.each(corpus)('%j serialises as its three parts joined', (value) => {
      expect(toSafeRedirectPath(value)).toBe(joinedParts(value))
    })

    test('keeps a trailing empty query or fragment, which the joined parts drop', () => {
      // `search` and `hash` read '' for an empty component, so the reassembly
      // dropped the delimiter; `href` keeps the input's own spelling.
      expect(toSafeRedirectPath('/?')).toBe('/?')
      expect(toSafeRedirectPath('/a#')).toBe('/a#')
      expect(toSafeRedirectPath('/a?#')).toBe('/a?#')
      expect(joinedParts('/?')).toBe('/')
    })

    test('never hands back a quote, angle bracket, space or control character', () => {
      // The serializer percent-encodes them in every component, so a sink never
      // receives characters that could leave an attribute or a markup context.
      const hostile = [
        '/"><img src=x>',
        '/a?q="<b>"',
        '/a#"<b> c"',
        '/a b\u0001c',
        '/a?\u007fx',
        '/<script>alert(1)</script>',
      ]
      // Positive control: the detector itself sees the raw characters.
      expect(hostile.every(hasRawUnsafeCharacter)).toBe(true)
      for (const value of hostile) {
        const target = toSafeRedirectPath(value)
        expect(target).toBeDefined()
        expect(hasRawUnsafeCharacter(target ?? '')).toBe(false)
      }
    })
  })
})

describe('toAllowedOriginAddress', () => {
  const allow = ['https://pay.example.com', 'http://localhost:4799']

  test('returns the parsed address on a listed origin', () => {
    expect(toAllowedOriginAddress('https://pay.example.com/checkout/cs_1', allow)).toBe(
      'https://pay.example.com/checkout/cs_1'
    )
    expect(toAllowedOriginAddress('http://localhost:4799/checkout', allow)).toBe(
      'http://localhost:4799/checkout'
    )
  })

  test('refuses a look-alike origin, another port and another scheme', () => {
    expect(toAllowedOriginAddress('https://pay.example.com.evil.test/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://pay.example.com:8443/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('http://pay.example.com/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('http://localhost:4800/x', allow)).toBeUndefined()
  })

  test('refuses script addresses, credentials, relative values and no list', () => {
    expect(toAllowedOriginAddress('javascript:alert(1)', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('data:text/html,hi', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://user:pw@pay.example.com/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('/checkout', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://pay.example.com/x', undefined)).toBeUndefined()
    expect(toAllowedOriginAddress('https://pay.example.com/x', [])).toBeUndefined()
    expect(toAllowedOriginAddress(42, allow)).toBeUndefined()
  })

  test('refuses a trailing-dot host, a protocol-relative value and credentials hiding the host', () => {
    expect(toAllowedOriginAddress('https://pay.example.com./x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('//pay.example.com/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://pay.example.com@evil.test/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://evil.test\\@pay.example.com/x', allow)).toBeUndefined()
    expect(toAllowedOriginAddress('https://pay.example.com%2eevil.test/x', allow)).toBeUndefined()
    expect(
      toAllowedOriginAddress('javascript://pay.example.com/%0aalert(1)', allow)
    ).toBeUndefined()
    expect(toAllowedOriginAddress('ws://localhost:4799/x', allow)).toBeUndefined()
  })

  test('an upper-case spelling of a listed origin is that origin, and the parser rebuilds it', () => {
    expect(toAllowedOriginAddress('HTTPS://PAY.EXAMPLE.COM/checkout', allow)).toBe(
      'https://pay.example.com/checkout'
    )
  })

  test('accepts plain http only to localhost, even when listed', () => {
    expect(
      toAllowedOriginAddress('http://pay.example.com/x', ['http://pay.example.com'])
    ).toBeUndefined()
  })
})

/** Why `target` would leave `page` at a sink, or `undefined` when it would not. */
const escapeOf = (target: string, page: string): string | undefined => {
  if (target.startsWith('//') || target.startsWith('/\\')) return 'protocol-relative'
  return new URL(target, page).origin === new URL(page).origin ? undefined : 'other origin'
}

describe('every accepted target stays on the page origin', () => {
  // Small pieces combined three deep: slashes, backslashes, dot segments and
  // their encodings, whitespace and control characters, userinfo, query and
  // fragment markers, and scheme-looking words. The invariant is read off the
  // RETURNED string, the one a sink receives, resolved against real pages.
  const pieces = [
    '/',
    '\\',
    '.',
    '..',
    '%2e',
    '%2E',
    '%2f',
    '%5c',
    '\t',
    '\n',
    '\r',
    '\0',
    ' ',
    String.fromCodePoint(0x20_28),
    '@',
    ':',
    '?',
    '#',
    'h',
    'JaVaScRiPt:',
  ]
  const combine = (depth: number): readonly string[] =>
    depth === 0 ? [''] : combine(depth - 1).flatMap((prefix) => pieces.map((p) => prefix + p))
  const candidates = ['', ...pieces, ...combine(2), ...combine(3)].map((tail) => `/${tail}`)
  const pages = [
    'https://app.example/',
    'https://app.example/a/b?x=1',
    'http://app.example:8080/d/',
  ]

  test('no accepted candidate resolves elsewhere or reads as protocol-relative', () => {
    const escapes = candidates.flatMap((candidate) => {
      const target = toSafeRedirectPath(candidate)
      if (target === undefined) return []
      return pages.flatMap((page) => {
        const reason = escapeOf(target, page)
        return reason === undefined ? [] : [`${JSON.stringify(candidate)}: ${reason}`]
      })
    })
    expect(escapes).toEqual([])
  })

  test('the predicate and the projection agree on every candidate', () => {
    const disagreements = candidates.filter(
      (candidate) => isSafeRedirectPath(candidate) !== (toSafeRedirectPath(candidate) !== undefined)
    )
    expect(disagreements).toEqual([])
  })

  test('the candidate set still holds both accepted and refused targets', () => {
    // Positive control: a generator that produced only refusals would pass the
    // invariant vacuously.
    expect(candidates.some((candidate) => toSafeRedirectPath(candidate) !== undefined)).toBe(true)
    expect(candidates.some((candidate) => toSafeRedirectPath(candidate) === undefined)).toBe(true)
    expect(escapeOf('//elsewhere.example', pages[0]!)).toBe('protocol-relative')
  })

  test('paths that merely contain a double slash later on keep working', () => {
    expect(toSafeRedirectPath('/a//b')).toBe('/a//b')
    expect(toSafeRedirectPath('/a/.//b')).toBe('/a//b')
    expect(toSafeRedirectPath('/search?next=//x')).toBe('/search?next=//x')
    expect(toSafeRedirectPath('/page#//x')).toBe('/page#//x')
    expect(toSafeRedirectPath('/@team')).toBe('/@team')
    expect(toSafeRedirectPath(`/${'a'.repeat(10_000)}`)).toBe(`/${'a'.repeat(10_000)}`)
  })
})
