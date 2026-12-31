/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { RedirectsSchema, stripLanguagePrefix } from '.'

describe('RedirectsSchema', () => {
  describe('Valid configurations', () => {
    test('should accept a minimal rule without an explicit status', () => {
      // GIVEN: the canonical retired-page rule (status omitted → 301 at runtime)
      const config = [{ from: '/products/platform', to: '/' }]

      // WHEN: validated against the schema
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: the rule is preserved and no status is materialized into the config
      expect(result).toHaveLength(1)
      expect(result[0]?.from).toBe('/products/platform')
      expect(result[0]?.to).toBe('/')
      expect(result[0]?.status).toBeUndefined()
    })

    test.each([301, 302, 307, 308] as const)('should accept status %i', (status) => {
      // GIVEN: a rule overriding the default status
      const config = [{ from: '/login', to: '/_admin/login', status }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: the status is preserved verbatim
      expect(result[0]?.status).toBe(status)
    })

    test('should accept an absolute http(s) URL as the target', () => {
      // GIVEN: a hand-off to a different origin
      const config = [{ from: '/status', to: 'https://status.example.com' }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: the absolute URL is preserved
      expect(result[0]?.to).toBe('https://status.example.com')
    })

    test('should accept a query string on the target path', () => {
      // GIVEN: a target carrying its own query
      const config = [{ from: '/old-pricing', to: '/pricing?plan=team' }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: the query survives decoding
      expect(result[0]?.to).toBe('/pricing?plan=team')
    })

    test('should accept a locale-prefixed from path (literal-match form)', () => {
      // GIVEN: a rule scoped to one locale only
      const config = [{ from: '/fr/produits', to: '/fr/' }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: it decodes — locale scoping is an authoring choice, not an error
      expect(result[0]?.from).toBe('/fr/produits')
    })

    test('should accept localizeTarget:false on a root-relative target', () => {
      // GIVEN: the opt-out on a target outside the locale namespace — the shape
      // an app needs for `/login` → `/_admin/login`
      const config = [{ from: '/login', to: '/_admin/login', localizeTarget: false }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: the flag is preserved verbatim — no default is materialized into
      // the config, mirroring how `status` is left absent
      expect(result[0]?.localizeTarget).toBe(false)
    })

    test('should leave localizeTarget undefined when omitted', () => {
      // GIVEN: a rule that never asks for the opt-out
      const config = [{ from: '/products/platform', to: '/' }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: nothing is injected — `AppEncoded` stays structurally identical to
      // the config the operator wrote, so the default lives in the runtime
      expect(result[0]?.localizeTarget).toBeUndefined()
    })

    test('should accept an explicit localizeTarget:true on a path target', () => {
      // GIVEN: the default spelled out rather than omitted
      const config = [{ from: '/products/platform', to: '/', localizeTarget: true }]

      // WHEN/THEN: allowed — it is only INERT on an absolute target
      expect(Schema.decodeSync(RedirectsSchema)(config)[0]?.localizeTarget).toBe(true)
    })

    test('should accept a multi-rule chain that does not ring', () => {
      // GIVEN: A → B and B → C (a chain, but acyclic)
      const config = [
        { from: '/a', to: '/b' },
        { from: '/b', to: '/c' },
      ]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: both rules decode — only rings are rejected
      expect(result).toHaveLength(2)
    })
  })

  describe('Invalid configurations', () => {
    test('should reject an empty array', () => {
      // GIVEN: a present-but-empty redirects block
      // WHEN/THEN: validation fails — declare rules or omit the key entirely
      expect(() => Schema.decodeSync(RedirectsSchema)([])).toThrow(/at least one/)
    })

    test('should reject a from path without a leading slash', () => {
      // GIVEN: a relative from path
      const config = [{ from: 'products/platform', to: '/' }]

      // WHEN/THEN: validation fails
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject a from path containing a query string', () => {
      // GIVEN: a from carrying a query (the incoming query is never the match key)
      const config = [{ from: '/search?q=old', to: '/search' }]

      // WHEN/THEN: validation fails rather than silently ignoring the query
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject a protocol-relative target (open redirect)', () => {
      // GIVEN: a `//evil.example.com` target, which a browser resolves as an
      // absolute cross-origin URL
      const config = [{ from: '/out', to: '//evil.example.com' }]

      // WHEN/THEN: validation fails — accepting this would turn the redirect
      // table into an open-redirect primitive. Cross-origin targets must carry
      // an explicit scheme so the intent is visible in review.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject a backslash-escaped target that resolves cross-origin', () => {
      // GIVEN: `/\evil.example.com`, which LOOKS root-relative.
      const config = [{ from: '/out', to: '/\\evil.example.com' }]

      // WHEN/THEN: validation fails. Every WHATWG parser normalises backslashes
      // to slashes for special schemes, so a browser reads this as the
      // protocol-relative form the `//` case above rejects.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject a target whose stripped whitespace yields a cross-origin URL', () => {
      // GIVEN: a tab between the slash and the host. Tab, CR and LF are removed
      // from a URL ANYWHERE in the string before parsing, so this collapses to
      // `//evil.example.com`.
      const config = [{ from: '/out', to: '/\tevil.example.com' }]

      // WHEN/THEN: validation fails.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should still accept an ordinary path and an explicit cross-origin URL', () => {
      // GIVEN: the two legitimate target shapes, including a query string.
      // The origin check must not narrow what was already valid — it changes
      // the verdict for exactly one input, the backslash form above.
      const config = [
        { from: '/a', to: '/products/platform' },
        { from: '/b', to: '/users/42?tab=1' },
        { from: '/c', to: 'https://partner.example.com/x' },
      ]

      // WHEN/THEN: validation succeeds.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).not.toThrow()
    })

    test('should reject a non-http(s) scheme target', () => {
      // GIVEN: a javascript: target (XSS vector)
      const config = [{ from: '/x', to: 'javascript:alert(1)' }]

      // WHEN/THEN: validation fails — only paths and http(s) URLs are targets
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject localizeTarget:false on an absolute target', () => {
      // GIVEN: the flag on a target that already leaves the app, where it can
      // change nothing
      const config = [{ from: '/status', to: 'https://status.example.com', localizeTarget: false }]

      // WHEN/THEN: validation fails naming the flag, so the author learns it is
      // inert here rather than shipping a config that quietly ignores it
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/localizeTarget/)
    })

    test('should reject localizeTarget:true on an absolute target too', () => {
      // GIVEN: the other value of the same inert flag
      const config = [{ from: '/status', to: 'https://status.example.com', localizeTarget: true }]

      // WHEN/THEN: also rejected — accepting `true` would teach that the flag
      // means something on an absolute target, which it does not
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/localizeTarget/)
    })

    test('should reject an unsupported status code', () => {
      // GIVEN: a 303 (not in the supported set)
      const config = [{ from: '/a', to: '/b', status: 303 }]

      // WHEN/THEN: validation fails
      expect(() => Schema.decodeUnknownSync(RedirectsSchema)(config)).toThrow()
    })

    test('should reject two rules declaring the same from path', () => {
      // GIVEN: an ambiguous table — one path, two targets
      const config = [
        { from: '/products/platform', to: '/' },
        { from: '/products/platform', to: '/partner' },
      ]

      // WHEN/THEN: validation fails naming the duplicated path
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(
        /Duplicate redirect 'from' path '\/products\/platform'/
      )
    })

    test('should reject a self-redirect', () => {
      // GIVEN: a rule pointing at its own path
      const config = [{ from: '/loop', to: '/loop' }]

      // WHEN/THEN: validation fails — the browser would loop forever
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })

    test('should reject a self-redirect disguised by a query string', () => {
      // GIVEN: a rule whose target is the same PATH with a query appended
      const config = [{ from: '/loop', to: '/loop?x=1' }]

      // WHEN/THEN: validation fails — the query is not part of the match key, so
      // the rule re-fires on its own target
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })

    test('should reject a two-rule cycle', () => {
      // GIVEN: A → B and B → A
      const config = [
        { from: '/a', to: '/b' },
        { from: '/b', to: '/a' },
      ]

      // WHEN/THEN: validation fails — one-hop server semantics do NOT stop the
      // browser from bouncing between the two forever
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/Redirect cycle detected/)
    })

    test('should reject a three-rule cycle', () => {
      // GIVEN: A → B → C → A
      const config = [
        { from: '/a', to: '/b' },
        { from: '/b', to: '/c' },
        { from: '/c', to: '/a' },
      ]

      // WHEN/THEN: validation fails on the longer ring too
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/Redirect cycle detected/)
    })
  })

  // ── L3: trailing-slash self-loop and cycle
  //
  // `/x/` and `/x` are the same page: the slash-free URL normalisation rule
  // answers `/x/` with a 301 to `/x`. So `{ from: '/x', to: '/x/' }` would loop
  // in the browser, the normalizer's own 301 re-firing the rule. The
  // self-redirect filter and the cycle detector read one helper,
  // `toComparablePath`, which drops the slash for both.

  describe('L3 — trailing-slash normalization in loop detection', () => {
    test('should reject a target differing from its from only by a trailing slash', () => {
      // GIVEN: a rule whose target is its own path plus a slash
      const config = [{ from: '/x', to: '/x/' }]

      // WHEN/THEN: rejected as the self-redirect it becomes, reusing the message
      // the exact-match case already emits
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })

    test('should reject a self-redirect carrying a trailing slash AND a query string', () => {
      // GIVEN: both normalizations must compose — the query is stripped first,
      // then the slash, or `/loop/?x=1` still compares unequal to `/loop`
      const config = [{ from: '/loop', to: '/loop/?x=1' }]

      // WHEN/THEN: rejected
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })

    test('should reject a two-rule cycle that only rings once trailing slashes are stripped', () => {
      // GIVEN: A → B/ and B → A. Compared with its slash, `/b/` matches no
      // `from`, so a cycle detector would walk off the end and report nothing,
      // while the BROWSER bounces between the two forever.
      const config = [
        { from: '/a', to: '/b/' },
        { from: '/b', to: '/a' },
      ]

      // WHEN/THEN: rejected. The self-redirect filter alone cannot see this
      // ring, which is why the slash is dropped in the shared helper.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/Redirect cycle detected/)
    })

    test('should still accept the canonical retirement rule targeting the root', () => {
      // GIVEN: `to: '/'`, the single most common target in every shipped config
      const config = [{ from: '/products/platform', to: '/' }]

      // WHEN: validated
      const result = Schema.decodeSync(RedirectsSchema)(config)

      // THEN: accepted, and the target survives unchanged. POSITIVE CONTROL: a
      // naive `replace(/\/+$/, '')` reduces `/` to the empty string, and the
      // comparable path must fall back to `/` rather than to `''` — otherwise
      // either every root-targeting rule breaks, or a rule `{ from: '/', to:
      // '/' }` is not caught.
      expect(result[0]?.to).toBe('/')
    })

    test('should still accept a locale-scoped rule whose target IS a language root', () => {
      // GIVEN: `/fr/produits` → `/fr/`, where the trailing slash is meaningful:
      // the bare language root is the ONE path whose canonical form carries it
      // (the slash-free URL normalisation rule exempts it from stripping at runtime for exactly this reason)
      const config = [{ from: '/fr/produits', to: '/fr/' }]

      // WHEN/THEN: still accepted — the two paths differ by far more than a
      // slash, so nothing here loops. POSITIVE CONTROL against an
      // over-eager implementation that compared only the stripped prefixes.
      expect(Schema.decodeSync(RedirectsSchema)(config)[0]?.to).toBe('/fr/')
    })

    test('should still accept a chain whose targets carry trailing slashes without ringing', () => {
      // GIVEN: A → B/ and B → C — a chain, not a ring, even after stripping
      const config = [
        { from: '/a', to: '/b/' },
        { from: '/b', to: '/c' },
      ]

      // WHEN/THEN: accepted. POSITIVE CONTROL for the cycle half: stripping
      // makes the detector see MORE edges, so a change that turned every
      // slash-carrying chain into a reported ring would pass the negative above.
      expect(Schema.decodeSync(RedirectsSchema)(config)).toHaveLength(2)
    })

    test('should still reject a self-redirect whose from AND to both carry the slash', () => {
      // GIVEN: `{ from: '/x/', to: '/x/' }` — byte-identical, the plainest
      // self-redirect there is, and an UNCONDITIONAL infinite loop: redirects
      // are registered before the canonicalization routes and the target is
      // emitted verbatim, so `/x/` matches, emits `/x/`, and matches again
      // without the normalizer ever being consulted.
      const config = [{ from: '/x/', to: '/x/' }]

      // WHEN/THEN: rejected. Comparing only the CANONICAL form sees `/x` ≠
      // `/x/` and accepts it, so both forms are compared.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })

    test('should still reject a two-rule ring whose from carries the trailing slash', () => {
      // GIVEN: `/a/ → /b` and `/b → /a/` — the mirror image of the ring above.
      // `/a/` is declared as a `from`, so the verbatim target claims it and the
      // browser bounces between the two forever.
      const config = [
        { from: '/a/', to: '/b' },
        { from: '/b', to: '/a/' },
      ]

      // WHEN/THEN: rejected. Canonicalizing every target would rewrite this
      // ring's return edge to `/a`, which matches no rule, so the walk would
      // fall off the end and report nothing.
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/Redirect cycle detected/)
    })

    test('should accept a rule that merely strips a slash, which does not loop', () => {
      // GIVEN: `{ from: '/x/', to: '/x' }` — redundant beside the normalizer, but
      // it emits `/x`, which does not match `/x/`, so it terminates.
      const config = [{ from: '/x/', to: '/x' }]

      // WHEN/THEN: accepted. POSITIVE CONTROL against over-correcting the two
      // guards above into a symmetric `strip(from) === strip(to)` comparison,
      // which would reject this valid rule.
      expect(Schema.decodeSync(RedirectsSchema)(config)[0]?.to).toBe('/x')
    })

    test('should newly reject a bare language root pointing at its own slashed form', () => {
      // GIVEN: `{ from: '/fr', to: '/fr/' }`. The engine already 301s `/fr` to
      // `/fr/` itself, so the rule duplicates that behaviour, and compared
      // without the slash it points at itself: it is refused on purpose.
      const config = [{ from: '/fr', to: '/fr/' }]

      // WHEN/THEN: rejected
      expect(() => Schema.decodeSync(RedirectsSchema)(config)).toThrow(/points at itself/)
    })
  })
})

describe('stripLanguagePrefix', () => {
  const codes = ['en', 'fr']

  test('should strip a configured language segment and report it', () => {
    // GIVEN: a locale-prefixed path
    // WHEN: normalized
    const result = stripLanguagePrefix('/fr/products/platform', codes)

    // THEN: the language is reported and the remainder is the bare path
    expect(result).toEqual({ language: 'fr', path: '/products/platform' })
  })

  test('should leave a non-language first segment untouched', () => {
    // GIVEN: an ordinary top-level path whose first segment is not a language
    // WHEN: normalized
    const result = stripLanguagePrefix('/about', codes)

    // THEN: nothing is stripped
    expect(result).toEqual({ language: undefined, path: '/about' })
  })

  test('should normalize a bare language root to /', () => {
    // GIVEN: the language homepage
    // WHEN: normalized
    const result = stripLanguagePrefix('/fr/', codes)

    // THEN: the remainder is the root path
    expect(result).toEqual({ language: 'fr', path: '/' })
  })

  test('should normalize a language segment with no trailing slash to /', () => {
    // GIVEN: `/en` (which the router 301s to `/en/`)
    // WHEN: normalized
    const result = stripLanguagePrefix('/en', codes)

    // THEN: the remainder is the root path
    expect(result).toEqual({ language: 'en', path: '/' })
  })

  test('should not strip a language-like segment when no languages are configured', () => {
    // GIVEN: a monolingual app (no language codes)
    // WHEN: normalized
    const result = stripLanguagePrefix('/fr/produits', [])

    // THEN: `/fr` is an ordinary path segment, not a locale
    expect(result).toEqual({ language: undefined, path: '/fr/produits' })
  })

  test('should not strip a segment that merely starts with a language code', () => {
    // GIVEN: `/french-press` — `fr` is a prefix of the segment, not the segment
    // WHEN: normalized
    const result = stripLanguagePrefix('/french-press', codes)

    // THEN: nothing is stripped (segment equality, not string prefix)
    expect(result).toEqual({ language: undefined, path: '/french-press' })
  })

  test('should strip only the first language segment', () => {
    // GIVEN: a path whose second segment also looks like a language
    // WHEN: normalized
    const result = stripLanguagePrefix('/en/fr/guide', codes)

    // THEN: only the leading one is treated as the locale
    expect(result).toEqual({ language: 'en', path: '/fr/guide' })
  })
})

const decode = (to: string) => Schema.decodeResult(RedirectsSchema)([{ from: '/faq', to }])

describe('a redirect target with a fragment', () => {
  test('a path target may end in a fragment, even one reading like a host or a scheme', () => {
    for (const to of ['/#q', '/p?x=1#q', '/#//evil.example', '/#javascript:x']) {
      expect(decode(to)._tag, to).toBe('Success')
    }
  })

  test('the escaping forms stay refused with a fragment', () => {
    for (const to of ['//h/#x', '/\\h/#x', '/\t/h#x']) {
      expect(decode(to)._tag, to).toBe('Failure')
    }
  })
})
