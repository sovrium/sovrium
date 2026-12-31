/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, describe } from 'bun:test'
import {
  buildDestinationUrl,
  eligibleTargets,
  matchesPredicate,
  parseAcceptLanguage,
  pickTargetIndex,
  resolveLinkOutcome,
  resolveLinkState,
} from './link-resolver'

const NOW = new Date('2026-06-15T12:00:00Z')
const PAST = '2026-01-01T00:00:00Z'
const FUTURE = '2027-01-01T00:00:00Z'
const ctx = { now: NOW, clickCount: 0 }

describe('resolveLinkState', () => {
  test('should report active when no lifecycle is declared', () => {
    expect(resolveLinkState({ slug: 'a', to: '/x' }, ctx)).toBe('active')
  })

  test('should report disabled when the config switches it off, whatever the window says', () => {
    // GIVEN: the kill switch has to win, or it would not be one
    const link = {
      slug: 'a',
      to: '/x',
      lifecycle: { enabled: false, validFrom: PAST, validUntil: FUTURE },
    }
    expect(resolveLinkState(link, ctx)).toBe('disabled')
  })

  test('should distinguish scheduled from expired rather than collapsing both', () => {
    // GIVEN: the two call for OPPOSITE operator actions — wait, versus republish.
    // An "inactive" label would hide which one applies.
    expect(resolveLinkState({ slug: 'a', to: '/x', lifecycle: { validFrom: FUTURE } }, ctx)).toBe(
      'scheduled'
    )
    expect(resolveLinkState({ slug: 'a', to: '/x', lifecycle: { validUntil: PAST } }, ctx)).toBe(
      'expired'
    )
  })

  test('should report active inside the window', () => {
    expect(
      resolveLinkState(
        { slug: 'a', to: '/x', lifecycle: { validFrom: PAST, validUntil: FUTURE } },
        ctx
      )
    ).toBe('active')
  })

  test('should SERVE exactly maxClicks and refuse the next one', () => {
    // GIVEN: `maxClicks: 2` means two clicks are served. The off-by-one here is
    // the difference between honouring a stated limit and shorting the last
    // person through the door.
    const link = { slug: 'a', to: '/x', lifecycle: { maxClicks: 2 } }
    expect(resolveLinkState(link, { now: NOW, clickCount: 0 })).toBe('active')
    expect(resolveLinkState(link, { now: NOW, clickCount: 1 })).toBe('active')
    expect(resolveLinkState(link, { now: NOW, clickCount: 2 })).toBe('exhausted')
  })

  test('should ignore an unparseable bound rather than treating it as expired', () => {
    // GIVEN: an unparseable date reached the row somehow (a hand-edited record).
    // Treating it as "expired" would silently kill a live link; ignoring it keeps
    // the link serving, which is the recoverable direction.
    expect(resolveLinkState({ slug: 'a', to: '/x', lifecycle: { validUntil: 'soon' } }, ctx)).toBe(
      'active'
    )
  })
})

describe('pickTargetIndex', () => {
  test('should always pick the only target', () => {
    expect(pickTargetIndex([{ weight: 5 }], 0.99)).toBe(0)
  })

  test('should split by relative weight, not percentage', () => {
    // GIVEN: 3:1 — the first target owns [0, 0.75)
    const targets = [{ weight: 3 }, { weight: 1 }]
    expect(pickTargetIndex(targets, 0)).toBe(0)
    expect(pickTargetIndex(targets, 0.74)).toBe(0)
    expect(pickTargetIndex(targets, 0.76)).toBe(1)
  })

  test('should treat an absent weight as 1, not 0', () => {
    // GIVEN: treating it as 0 would silently drop a declared destination from the
    // rotation while it still reads as participating in the config
    const targets = [{ weight: 3 }, {}]
    expect(pickTargetIndex(targets, 0.9)).toBe(1)
  })

  test('should stay in range at the top of the draw', () => {
    // GIVEN: floating-point accumulation can leave the final bound a hair under
    // the threshold; returning `length` would index past the end
    expect(pickTargetIndex([{ weight: 1 }, { weight: 1 }], 0.999_999_999)).toBe(1)
  })

  test('should fall back to the first target when every weight is zero', () => {
    expect(pickTargetIndex([{ weight: 0 }, { weight: 0 }], 0.5)).toBe(0)
  })
})

describe('buildDestinationUrl', () => {
  const utm = { source: 'linkedin', medium: 'social', campaign: 'q3' }

  test('should append declared parameters to a bare destination', () => {
    const url = new URL(buildDestinationUrl('https://example.com/p', utm, ''))
    expect(url.searchParams.get('utm_source')).toBe('linkedin')
    expect(url.searchParams.get('utm_campaign')).toBe('q3')
  })

  test('should preserve the destination’s own parameters', () => {
    // GIVEN: clobbering `plan` would silently change which page loads
    const url = new URL(buildDestinationUrl('https://example.com/p?plan=team', utm, ''))
    expect(url.searchParams.get('plan')).toBe('team')
    expect(url.searchParams.get('utm_source')).toBe('linkedin')
  })

  test('should let the destination win over the declared block', () => {
    // GIVEN: writing a parameter INTO the destination is the most explicit
    // statement of intent available
    const url = new URL(buildDestinationUrl('https://example.com/p?utm_source=partner', utm, ''))
    expect(url.searchParams.get('utm_source')).toBe('partner')
    expect(url.searchParams.get('utm_medium')).toBe('social')
  })

  test('should let the request override the declared block but not the destination', () => {
    const open = new URL(buildDestinationUrl('https://example.com/p', utm, 'utm_source=twitter'))
    expect(open.searchParams.get('utm_source')).toBe('twitter')

    const pinned = new URL(
      buildDestinationUrl('https://example.com/p?utm_source=partner', utm, 'utm_source=twitter')
    )
    expect(pinned.searchParams.get('utm_source')).toBe('partner')
  })

  test('should never forward the QR marker to the destination', () => {
    // GIVEN: the marker is OURS. Leaking it would put `qr=1` into the customer's
    // own analytics, where it means nothing.
    const url = buildDestinationUrl('https://example.com/p', undefined, 'qr=1&ref=poster')
    expect(url).not.toContain('qr=1')
    expect(url).toContain('ref=poster')
  })

  test('should leave a destination untouched when there is nothing to merge', () => {
    expect(buildDestinationUrl('https://example.com/p', undefined, '')).toBe(
      'https://example.com/p'
    )
  })

  test('should work on an app-relative destination', () => {
    expect(buildDestinationUrl('/pricing', { source: 'x' }, '')).toBe('/pricing?utm_source=x')
  })
})

describe('resolveLinkOutcome', () => {
  const base = { now: NOW, clickCount: 0, requestSearch: '', draw: 0 }

  test('should redirect an active link and name the chosen target', () => {
    const outcome = resolveLinkOutcome({ slug: 'a', to: 'https://example.com/p' }, base)
    expect(outcome).toEqual({
      kind: 'redirect',
      location: 'https://example.com/p',
      targetIndex: 0,
    })
  })

  test('should record index 0 for a single-destination link', () => {
    // GIVEN: the attribution key is written from the first click of every link,
    // so a split added later reads back through data that predates it
    const outcome = resolveLinkOutcome({ slug: 'a', to: '/x' }, base)
    expect(outcome.kind === 'redirect' && outcome.targetIndex).toBe(0)
  })

  test('should answer gone with no location for a dead link', () => {
    // GIVEN: 410, not 404 — the URL did exist
    const outcome = resolveLinkOutcome(
      { slug: 'a', to: '/x', lifecycle: { validUntil: PAST } },
      base
    )
    expect(outcome).toEqual({ kind: 'gone' })
  })

  test('should redirect to expiredTo instead, when one is declared', () => {
    // GIVEN: a printed link cannot be recalled, so a fallback beats a dead end
    const outcome = resolveLinkOutcome(
      { slug: 'a', to: '/x', lifecycle: { validUntil: PAST, expiredTo: '/ended' } },
      base
    )
    expect(outcome).toEqual({ kind: 'gone', location: '/ended' })
  })

  test('should resolve through a target list and merge campaign parameters', () => {
    const outcome = resolveLinkOutcome(
      {
        slug: 'a',
        targets: [{ to: 'https://example.com/a', weight: 3 }, { to: 'https://example.com/b' }],
        utm: { source: 'linkedin' },
      },
      { ...base, draw: 0.9 }
    )
    expect(outcome.kind).toBe('redirect')
    expect(outcome.kind === 'redirect' && outcome.targetIndex).toBe(1)
    expect(outcome.kind === 'redirect' && outcome.location).toContain('utm_source=linkedin')
  })

  test('should answer gone for a link with no destination at all', () => {
    // GIVEN: the schema rejects this, but the resolver also runs on database rows
    // it never validated, so it must stay total
    expect(resolveLinkOutcome({ slug: 'a' }, base)).toEqual({ kind: 'gone' })
  })
})

describe('parseAcceptLanguage', () => {
  test('should reduce a weighted header to its primary subtags', () => {
    expect(parseAcceptLanguage('fr-FR,fr;q=0.9,en;q=0.5')).toEqual(['fr', 'fr', 'en'])
  })

  test('should yield nothing for a missing or wildcard-only header', () => {
    // GIVEN: `*` names no language, so a language predicate must not match on it
    expect(parseAcceptLanguage(undefined)).toEqual([])
    expect(parseAcceptLanguage('*')).toEqual([])
  })
})

describe('matchesPredicate', () => {
  const IPHONE = { device: 'mobile', os: 'iOS', languages: ['en'] }

  test('should admit everyone when no predicate is declared', () => {
    expect(matchesPredicate(undefined, {})).toBe(true)
  })

  test('should match case-insensitively, so a config saying ios meets a parser saying iOS', () => {
    expect(matchesPredicate({ os: ['ios'] }, IPHONE)).toBe(true)
  })

  test('should require EVERY declared key, which is what makes a deep link possible', () => {
    // GIVEN: mobile AND iOS. An Android phone satisfies the first half only.
    const when = { device: ['mobile'], os: ['ios'] }
    expect(matchesPredicate(when, IPHONE)).toBe(true)
    expect(matchesPredicate(when, { device: 'mobile', os: 'Android' })).toBe(false)
  })

  test('should FAIL OPEN when the data source said nothing', () => {
    // GIVEN: no country header, which is the DEFAULT for a self-hosted instance
    // rather than an edge case. Not matching sends the visitor to the
    // predicate-free default; matching would send everyone to a regional page.
    expect(matchesPredicate({ country: ['FR'] }, {})).toBe(false)
    expect(matchesPredicate({ country: ['FR'] }, { country: 'FR' })).toBe(true)
  })

  test('should match a language against any subtag the visitor accepts', () => {
    expect(matchesPredicate({ language: ['fr'] }, { languages: ['en', 'fr'] })).toBe(true)
    expect(matchesPredicate({ language: ['fr'] }, { languages: ['en'] })).toBe(false)
  })
})

describe('eligibleTargets', () => {
  const IPHONE = { device: 'mobile', os: 'iOS' }

  test('should keep the ORIGINAL indices, because targetIndex is the analytics join key', () => {
    // GIVEN: an index into a filtered list would name a different destination on
    // every request, and the A/B report would be built on a key meaning nothing
    const targets = [{ to: '/mobile', when: { device: ['mobile'] } }, { to: '/default' }]
    expect(eligibleTargets(targets, { device: 'desktop' })).toEqual([
      { target: targets[1]!, index: 1 },
    ])
  })

  test('should prefer the more specific predicate over the broader one', () => {
    // GIVEN: an iPhone satisfies both. Without specificity, declaration order
    // decides — and a broad rule added later silently captures narrow traffic.
    const targets = [
      { to: '/mobile', when: { device: ['mobile'] } },
      { to: '/ios', when: { device: ['mobile'], os: ['ios'] } },
      { to: '/default' },
    ]
    expect(eligibleTargets(targets, IPHONE).map((entry) => entry.index)).toEqual([1])
  })

  test('should fall through to the unpredicated targets when nothing matched', () => {
    const targets = [{ to: '/fr', when: { country: ['FR'] } }, { to: '/global' }]
    expect(eligibleTargets(targets, {}).map((entry) => entry.index)).toEqual([1])
  })

  test('should return every target when a row has no unpredicated fallback', () => {
    // GIVEN: config cannot reach this (validation refuses it), but a row minted
    // through the console can — and 410-ing a link that is alive is worse
    const targets = [{ to: '/a', when: { device: ['desktop'] } }]
    expect(eligibleTargets(targets, IPHONE).map((entry) => entry.index)).toEqual([0])
  })

  test('should leave an unpredicated list entirely alone, so a plain rotation is untouched', () => {
    const targets = [{ to: '/a', weight: 3 }, { to: '/b' }]
    expect(eligibleTargets(targets, IPHONE).map((entry) => entry.index)).toEqual([0, 1])
  })
})

describe('resolveLinkOutcome — the password gate', () => {
  const base = { now: NOW, clickCount: 0, requestSearch: '', draw: 0 }

  test('should gate a link whose password was not satisfied', () => {
    expect(resolveLinkOutcome({ slug: 'a', to: '/x', password: '$env.P' }, base)).toEqual({
      kind: 'gated',
    })
  })

  test('should redirect once the caller reports the password satisfied', () => {
    const outcome = resolveLinkOutcome(
      { slug: 'a', to: '/x', password: '$env.P' },
      { ...base, passwordSatisfied: true }
    )
    expect(outcome.kind).toBe('redirect')
  })

  test('should apply lifecycle BEFORE the gate, so an expired gated link never prompts', () => {
    // GIVEN: asking for a password to something that no longer exists wastes the
    // visitor's time and tells them a password would have worked
    expect(
      resolveLinkOutcome(
        { slug: 'a', to: '/x', password: '$env.P', lifecycle: { validUntil: PAST } },
        base
      )
    ).toEqual({ kind: 'gone' })
  })

  test('should route a gated link by predicate once it is unlocked', () => {
    const outcome = resolveLinkOutcome(
      {
        slug: 'a',
        password: '$env.P',
        targets: [{ to: '/ios', when: { os: ['ios'] } }, { to: '/default' }],
      },
      { ...base, passwordSatisfied: true, visitor: { os: 'iOS' } }
    )
    expect(outcome.kind === 'redirect' && outcome.location).toBe('/ios')
  })
})

describe('buildDestinationUrl with a fragment', () => {
  test('writes the parameters before the fragment, on a path and an absolute destination', () => {
    expect(buildDestinationUrl('/pricing#plans', { source: 'news' }, '')).toBe(
      '/pricing?utm_source=news#plans'
    )
    expect(buildDestinationUrl('https://d.example/g?x=1#install', undefined, '?y=2')).toBe(
      'https://d.example/g?x=1&y=2#install'
    )
    expect(buildDestinationUrl('/pricing#plans', undefined, '')).toBe('/pricing#plans')
  })
})

describe('a destination a browser sends to another site', () => {
  const base = { now: NOW, clickCount: 0, requestSearch: '', draw: 0 }

  test('is never followed: a link with no other target answers as unserved', () => {
    expect(resolveLinkOutcome({ slug: 'a', to: '/\\evil.example/pricing' }, base)).toEqual({
      kind: 'unserved',
    })
  })

  test('a rotation skips it and keeps the declared index of the target it picks', () => {
    const outcome = resolveLinkOutcome(
      {
        slug: 'a',
        targets: [{ to: '/\\evil.example/a' }, { to: 'https://example.com/b' }],
      },
      base
    )
    expect(outcome).toEqual({ kind: 'redirect', location: 'https://example.com/b', targetIndex: 1 })
  })

  test('an expired destination of that shape answers gone with no address', () => {
    const outcome = resolveLinkOutcome(
      { slug: 'a', to: '/p', lifecycle: { enabled: false, expiredTo: '/\\evil.example' } },
      base
    )
    expect(outcome).toEqual({ kind: 'gone' })
  })
})
