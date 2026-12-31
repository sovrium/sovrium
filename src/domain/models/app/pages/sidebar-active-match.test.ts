/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  normalizeSidebarPath,
  sidebarEntryMatches,
  sidebarEntrySpecificity,
  sidebarRequestAddress,
} from './sidebar-active-match'

describe('normalizeSidebarPath', () => {
  test('drops the query string, so a paginated view still matches its own entry', () => {
    expect(normalizeSidebarPath('/tables?page=2')).toBe('/tables')
  })

  test('drops the fragment', () => {
    expect(normalizeSidebarPath('/tables#rows')).toBe('/tables')
  })

  test('drops a trailing slash but keeps the root as /', () => {
    expect(normalizeSidebarPath('/tables/')).toBe('/tables')
    expect(normalizeSidebarPath('/')).toBe('/')
  })

  test('turns an empty path into the root', () => {
    expect(normalizeSidebarPath('')).toBe('/')
  })
})

describe('sidebarEntryMatches', () => {
  test('exact is the default: an entry claims its own page and nothing below it', () => {
    expect(sidebarEntryMatches('/tables', undefined, '/tables')).toBe(true)
    expect(sidebarEntryMatches('/tables', undefined, '/tables/clients')).toBe(false)
  })

  test('exact ignores a trailing slash and a query on either side', () => {
    expect(sidebarEntryMatches('/tables/', 'exact', '/tables?page=2')).toBe(true)
  })

  test('prefix claims the entry page and anything below it', () => {
    expect(sidebarEntryMatches('/tables', 'prefix', '/tables')).toBe(true)
    expect(sidebarEntryMatches('/tables', 'prefix', '/tables/clients')).toBe(true)
    expect(sidebarEntryMatches('/tables', 'prefix', '/tables/clients/42')).toBe(true)
  })

  test('prefix does NOT claim a sibling sharing its opening characters', () => {
    // The failure a bare `startsWith` ships: /tables would light up while the
    // reader is somewhere it has no relationship to.
    expect(sidebarEntryMatches('/tables', 'prefix', '/tables-archive')).toBe(false)
  })

  test('a root entry declaring prefix still claims only the root', () => {
    // Honouring `prefix` literally here would mark every page of the app at
    // once — a navigation claiming to be everywhere says as little as one
    // claiming to be nowhere.
    expect(sidebarEntryMatches('/', 'prefix', '/')).toBe(true)
    expect(sidebarEntryMatches('/', 'prefix', '/reports')).toBe(false)
  })

  test('an unrecognised activeMatch falls back to exact rather than to prefix', () => {
    // The parameter is deliberately `unknown`: one caller holds a decoded item,
    // the other holds JSON out of a data-island-props attribute.
    expect(sidebarEntryMatches('/tables', 'anything-else', '/tables/clients')).toBe(false)
    expect(sidebarEntryMatches('/tables', 'anything-else', '/tables')).toBe(true)
  })
})

describe('sidebarEntryMatches: an href that DECLARES a query', () => {
  // The design-system console's UI kit is twelve rows all pointing at one page
  // and told apart only by `?category=`. Without this clause every one of them
  // would match at once, on the unfiltered page and on every filtered one —
  // twelve simultaneous answers to the one question `aria-current` exists to
  // answer.

  test('claims the page only when the request carries the pair it declares', () => {
    expect(
      sidebarEntryMatches('/kit?category=interactive', 'exact', '/kit?category=interactive')
    ).toBe(true)
  })

  test('does NOT claim the page when the request carries a different value', () => {
    expect(sidebarEntryMatches('/kit?category=interactive', 'exact', '/kit?category=layout')).toBe(
      false
    )
    // ...and the sibling does, so a rule keyed on anything but the query cannot pass.
    expect(sidebarEntryMatches('/kit?category=layout', 'exact', '/kit?category=layout')).toBe(true)
  })

  test('does NOT claim the page when the request carries no query at all', () => {
    // The reader has not chosen a filter, so no filter row is where they are.
    expect(sidebarEntryMatches('/kit?category=interactive', 'exact', '/kit')).toBe(false)
  })

  test('still claims the page when the request carries EXTRA pairs it says nothing about', () => {
    // Subset, not equality: paginating a filtered list does not move the reader
    // off the filter they chose.
    expect(
      sidebarEntryMatches('/kit?category=layout', 'exact', '/kit?category=layout&page=2')
    ).toBe(true)
  })

  test('demands every pair it declares, not just one of them', () => {
    expect(sidebarEntryMatches('/kit?a=1&b=2', 'exact', '/kit?a=1&b=2')).toBe(true)
    expect(sidebarEntryMatches('/kit?a=1&b=2', 'exact', '/kit?a=1')).toBe(false)
  })

  test('the path still has to match first', () => {
    expect(sidebarEntryMatches('/kit?category=layout', 'exact', '/other?category=layout')).toBe(
      false
    )
  })

  test('the query clause applies under prefix too', () => {
    expect(
      sidebarEntryMatches('/kit?category=layout', 'prefix', '/kit/button?category=layout')
    ).toBe(true)
    expect(sidebarEntryMatches('/kit?category=layout', 'prefix', '/kit/button')).toBe(false)
  })

  test('a value is compared decoded, so an escaped request still matches', () => {
    expect(sidebarEntryMatches('/kit?q=a b', 'exact', '/kit?q=a%20b')).toBe(true)
  })

  test('a `?` inside the FRAGMENT is not a query', () => {
    // `#` comes after `?` in a URL, so anything past the hash belongs to the
    // fragment. Read the other way round, this href would declare a filter it
    // does not have and stop matching its own page.
    expect(sidebarEntryMatches('/kit#tab?category=layout', 'exact', '/kit')).toBe(true)
  })
})

describe('sidebarEntryMatches: a REPEATED parameter name resolves first-wins', () => {
  // The two runtimes reach the predicate through different parsers, and only
  // one of them can be changed. Hono's `c.req.query()` collapses a repeated
  // name to its FIRST occurrence (`results[name] ??= value`), so the server
  // literally cannot see the second. `location.search` keeps both. Without a
  // dedupe here, `/kit?category=interactive&category=layout` marks one row
  // before hydration and two after it — the many rows at once the
  // declared-query clause exists to prevent.

  test('the request side keeps the first occurrence and drops the rest', () => {
    const repeated = '/kit?category=interactive&category=layout'
    expect(sidebarEntryMatches('/kit?category=interactive', 'exact', repeated)).toBe(true)
    expect(sidebarEntryMatches('/kit?category=layout', 'exact', repeated)).toBe(false)
  })

  test('the two runtimes agree, which is the whole point', () => {
    // Left: what the server compares against, `c.req.query()` having already
    // collapsed the pair. Right: what the island reads off `location.search`.
    const server = sidebarRequestAddress('/kit', { category: 'interactive' })
    const client = '/kit?category=interactive&category=layout'
    for (const href of ['/kit?category=interactive', '/kit?category=layout', '/kit']) {
      expect(sidebarEntryMatches(href, 'exact', client)).toBe(
        sidebarEntryMatches(href, 'exact', server)
      )
    }
  })

  test('a repeated name in the DECLARED href resolves the same way', () => {
    // No shipped href declares one — every authored query is a single
    // `?key=value` — so this is a no-op in the product. It is deduped anyway
    // because both sides go through one helper: demanding BOTH values, which a
    // `Record<string, string>` request can never carry, would make such an href
    // unmatchable on the server and matchable on the client.
    const declared = '/kit?category=interactive&category=layout'
    expect(sidebarEntryMatches(declared, 'exact', '/kit?category=interactive')).toBe(true)
    expect(sidebarEntryMatches(declared, 'exact', '/kit?category=layout')).toBe(false)
  })

  test('DISTINCT names are untouched — the dedupe keys on the name, not the query', () => {
    // The guard against a dedupe too coarse to tell `a` from `b`.
    expect(sidebarEntryMatches('/kit?a=1&b=2', 'exact', '/kit?a=1&b=2&a=9')).toBe(true)
    expect(sidebarEntryMatches('/kit?a=1&b=2', 'exact', '/kit?a=9&b=2&a=1')).toBe(false)
  })
})

describe('sidebarEntryMatches: an href that declares NO query is unchanged', () => {
  // The BOUND. This is a narrowing of `exact` for hrefs that opt in by
  // declaring a filter, not of every entry in the product.

  test('matches a request carrying an unrelated query', () => {
    // A reader who sorted `/tables` has not left `/tables`.
    expect(sidebarEntryMatches('/tables', 'exact', '/tables?sort=name')).toBe(true)
    expect(sidebarEntryMatches('/tables', undefined, '/tables?page=2&sort=name')).toBe(true)
  })

  test('matches under prefix through a query as well', () => {
    expect(sidebarEntryMatches('/tables', 'prefix', '/tables/clients?page=2')).toBe(true)
  })

  test('the root entry is unaffected by a query', () => {
    expect(sidebarEntryMatches('/', undefined, '/?ref=email')).toBe(true)
  })

  test('a `showWhen.section` gate is unaffected — a section never declares a query', () => {
    // `sidebar-scope-resolver.ts` calls the predicate as
    // `sidebarEntryMatches(section, 'prefix', fullPath)`. The section is a path,
    // so the clause is vacuous for it in both directions.
    expect(sidebarEntryMatches('/design/ui-kit', 'prefix', '/design/ui-kit?category=layout')).toBe(
      true
    )
    expect(
      sidebarEntryMatches('/design/ui-kit', 'prefix', '/design/ui-kit/button?category=layout')
    ).toBe(true)
    expect(sidebarEntryMatches('/design/ui-kit', 'prefix', '/design?category=layout')).toBe(false)
  })
})

describe('sidebarRequestAddress', () => {
  test('returns the path untouched when there is no query', () => {
    expect(sidebarRequestAddress('/kit')).toBe('/kit')
    expect(sidebarRequestAddress('/kit', {})).toBe('/kit')
  })

  test('round-trips through the matcher, which is the only thing it is for', () => {
    const address = sidebarRequestAddress('/kit', { category: 'interactive' })
    expect(sidebarEntryMatches('/kit?category=interactive', 'exact', address)).toBe(true)
    expect(sidebarEntryMatches('/kit?category=layout', 'exact', address)).toBe(false)
    expect(sidebarEntryMatches('/kit', 'exact', address)).toBe(true)
  })

  test('round-trips a value needing escaping', () => {
    const address = sidebarRequestAddress('/kit', { q: 'a b&c' })
    expect(sidebarEntryMatches('/kit?q=a b%26c', 'exact', address)).toBe(true)
    expect(sidebarEntryMatches('/kit?q=a b', 'exact', address)).toBe(false)
  })
})

describe('sidebarEntrySpecificity', () => {
  test('ranks a deeper path above the section that contains it', () => {
    expect(sidebarEntrySpecificity('/handbook/onboarding')).toBeGreaterThan(
      sidebarEntrySpecificity('/handbook')
    )
  })

  test('measures the path as the match compares it, a trailing slash ignored', () => {
    expect(sidebarEntrySpecificity('/handbook/')).toBe(sidebarEntrySpecificity('/handbook'))
  })

  test('ranks an entry declaring a query above the unfiltered page', () => {
    expect(sidebarEntrySpecificity('/kit?category=interactive')).toBeGreaterThan(
      sidebarEntrySpecificity('/kit')
    )
  })

  test('gives equal hrefs the same measure, whatever the query encoding', () => {
    expect(sidebarEntrySpecificity('/kit?q=a b')).toBe(sidebarEntrySpecificity('/kit?q=a%20b'))
  })
})
