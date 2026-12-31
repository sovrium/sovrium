/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import { Schema } from 'effect'
import { LinksSchema, linkTargets } from '.'

const decode = Schema.decodeUnknownSync(LinksSchema)

describe('LinksSchema', () => {
  describe('Valid configurations', () => {
    test('should accept the minimal link — a slug and a destination', () => {
      // GIVEN: the canonical short link
      const config = [{ slug: 'spring-promo', to: 'https://example.com/pricing' }]
      // WHEN: validated against the schema
      const result = decode(config)
      // THEN: it round-trips with nothing materialized into the config
      expect(result).toHaveLength(1)
      expect(result[0]?.slug).toBe('spring-promo')
      expect(result[0]?.targets).toBeUndefined()
      expect(result[0]?.lifecycle).toBeUndefined()
    })

    test('should accept a fully specified campaign link', () => {
      const config = [
        {
          slug: 'q3-launch',
          to: 'https://example.com/launch',
          title: 'Q3 launch announcement',
          tags: ['q3-launch', 'social'],
          notes: 'Shared in the September newsletter.',
          utm: { source: 'newsletter', medium: 'email', campaign: 'q3-launch' },
          lifecycle: { validUntil: '2026-09-30T23:59:59Z', maxClicks: 5000 },
        },
      ]
      expect(decode(config)).toEqual(config)
    })

    test('should accept a weighted rotation declared through targets', () => {
      const config = [
        {
          slug: 'ab-test',
          targets: [
            { to: 'https://example.com/a', weight: 3 },
            { to: 'https://example.com/b', weight: 1 },
          ],
        },
      ]
      expect(decode(config)).toEqual(config)
    })

    test('should accept several links with distinct slugs', () => {
      expect(
        decode([
          { slug: 'a', to: '/x' },
          { slug: 'b', to: '/y' },
        ])
      ).toHaveLength(2)
    })
  })

  describe('Invalid configurations', () => {
    test('should reject an empty array — omit the key instead', () => {
      expect(() => decode([])).toThrow(/at least one link/)
    })

    test('should reject a link declaring both to and targets as ambiguous', () => {
      // GIVEN: `to` is sugar for a one-element `targets` list, so declaring both
      // leaves no answer to "which destination wins?"
      expect(() =>
        decode([{ slug: 'a', to: 'https://example.com/a', targets: [{ to: '/b' }] }])
      ).toThrow(/declares both 'to' and 'targets'/)
    })

    test('should reject a link declaring no destination at all', () => {
      expect(() => decode([{ slug: 'a', title: 'Untargeted' }])).toThrow(/declares no destination/)
    })

    test('should reject an empty targets list', () => {
      expect(() => decode([{ slug: 'a', targets: [] }])).toThrow(/at least one destination/)
    })

    test('should reject a duplicate slug, which would give one URL two destinations', () => {
      // GIVEN: two declarations of /l/promo. Silently taking the first would make
      // the config's meaning depend on array order.
      expect(() =>
        decode([
          { slug: 'promo', to: '/a' },
          { slug: 'promo', to: '/b' },
        ])
      ).toThrow(/Duplicate link slug 'promo'/)
    })

    test.each(['Q3-Launch', 'q3 launch', 'q3--launch'])(
      'should reject the malformed tag %p',
      (tag) => {
        // GIVEN: tags are lowercase and separator-joined so console filtering
        // never has to case-fold
        expect(() => decode([{ slug: 'a', to: '/x', tags: [tag] }])).toThrow()
      }
    )

    test('should reject more than 20 tags', () => {
      const tags = Array.from({ length: 21 }, (_, i) => `tag-${String(i)}`)
      expect(() => decode([{ slug: 'a', to: '/x', tags }])).toThrow()
    })

    test('should reject an empty title rather than accept a blank console label', () => {
      expect(() => decode([{ slug: 'a', to: '/x', title: '' }])).toThrow()
    })
  })
})

describe('linkTargets', () => {
  test('should unwrap the single-destination `to` sugar into a one-element list', () => {
    // GIVEN: the sugar form
    // WHEN: normalized
    // THEN: callers see the same shape they would for an explicit list, which
    // is what lets a target carry predicates without touching any call site
    expect(linkTargets({ to: 'https://example.com/a' })).toEqual([{ to: 'https://example.com/a' }])
  })

  test('should return an explicit targets list untouched', () => {
    const targets = [{ to: '/a', weight: 2 }, { to: '/b' }]
    expect(linkTargets({ targets })).toBe(targets)
  })

  test('should prefer targets when both are somehow present', () => {
    // GIVEN: the schema rejects this combination, but the helper is also called
    // on database rows the schema never saw. It must still be total.
    expect(linkTargets({ to: '/sugar', targets: [{ to: '/list' }] })).toEqual([{ to: '/list' }])
  })

  test('should return an empty list when there is no destination', () => {
    expect(linkTargets({})).toEqual([])
  })
})

describe('password — the gate', () => {
  test('should accept an $env. reference', () => {
    const config = [{ slug: 'deck', to: 'https://example.com/d.pdf', password: '$env.DECK_PW' }]
    expect(decode(config)).toEqual(config)
  })

  test.each(['hunter2', '$env.lowercase', '$ENV.X', 'env.X', ''])(
    'should reject the literal password %p',
    (password) => {
      // GIVEN: a literal in config is committed to git, reviewed in a pull
      // request, and mirrored to any public remote — three places a secret can
      // never be recalled from. The refusal is what keeps it out of the commit.
      expect(() => decode([{ slug: 'deck', to: 'https://example.com/d.pdf', password }])).toThrow()
    }
  )

  test('should leave an ungated link entirely alone', () => {
    const config = [{ slug: 'plain', to: 'https://example.com/x' }]
    expect(decode(config)).toEqual(config)
  })
})

describe('linkTargets — with predicates', () => {
  test('should carry a target predicate through, so the resolver can read it', () => {
    // GIVEN: `when` must survive the single unwrapping site, because the
    // resolver's filter step reads it there
    const targets = [{ to: '/ios', when: { os: ['ios'] } }, { to: '/default' }]
    expect(linkTargets({ targets })).toEqual(targets)
  })

  test('should give the `to` sugar no predicate, so it is always the fallback', () => {
    expect(linkTargets({ to: '/x' })).toEqual([{ to: '/x' }])
  })
})
