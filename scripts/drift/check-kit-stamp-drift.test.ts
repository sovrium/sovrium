/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { auditKitStamps, auditPage } from './check-kit-stamp-drift'

/**
 * A guard whose failure path is never exercised is a comment. Every case below
 * feeds the predicate an input that SHOULD flag, and the passing cases exist to
 * pin that the violating ones fail for the STATED reason rather than
 * incidentally — above all that a page stamping only part of the catalogue,
 * which is the normal state of every page here, is never a finding.
 *
 * The check itself ships the same shapes as canaries, run before the real
 * corpus. These are the same predicate at finer grain: a canary can only say
 * "something flagged", where a test says WHICH page and about WHAT name.
 */

const CATALOGUE: ReadonlySet<string> = new Set(['card', 'container', 'form', 'link', 'text'])

/** One page stamping `stamps`, each on its own element. */
const pageOf = (stamps: readonly string[]): unknown => ({
  id: 'fixture',
  components: [
    {
      type: 'container',
      children: stamps.map((type) => ({ type, props: { 'data-design-kit-type': type } })),
    },
  ],
})

const audit = (page: unknown) => auditKitStamps({ pages: [page], catalogued: CATALOGUE })

// =============================================================================
// The assertion — every stamped name is a catalogued component type
// =============================================================================

describe('every stamped name is catalogued', () => {
  test('flags a name outside the catalogue, which is the renamed-type case', () => {
    const { findings } = audit(pageOf(['comment-count']))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.detail).toContain('comment-count')
    expect(findings[0]?.page).toBe('fixture')
  })

  test('flags every bad name on the page, not just the first', () => {
    const { findings } = audit(pageOf(['card', 'comment-count', 'text', 'reaction-bar']))
    expect(findings.map((finding) => finding.detail.match(/`([^`]+)`/)?.[1]).toSorted()).toEqual([
      'comment-count',
      'reaction-bar',
    ])
  })

  test('a REFUSED but catalogued type is legal — `form` is refused for DRAWING only', () => {
    // `EXCLUDED_TYPES` refuses `form` inside a preview frame; it stays inside
    // the catalogue and has a type page. A check that read the exclusion as
    // "not a type" would flag every page that legitimately documented one.
    expect(audit(pageOf(['form'])).findings).toEqual([])
  })

  test('stamping a strict SUBSET of the catalogue is never a finding', () => {
    // A dialog and a drawer are states rather than parts, so they cannot appear
    // in a screen at rest. Catalogue COVERAGE is `-060`'s claim, not this one.
    const result = audit(pageOf(['card', 'text']))
    expect(result.findings).toEqual([])
    expect(result.distinctTypes).toBe(2)
  })

  test('reports the same bad name once per page, not once per occurrence', () => {
    // Findings are built from the DISTINCT set: `link` is stamped 411 times in
    // the real app, and a rename must not print 411 identical lines.
    const repeated = {
      id: 'fixture',
      components: [
        { props: { 'data-design-kit-type': 'comment-count' } },
        { props: { 'data-design-kit-type': 'comment-count' } },
        { props: { 'data-design-kit-type': 'comment-count' } },
      ],
    }
    const result = audit(repeated)
    expect(result.findings).toHaveLength(1)
    expect(result.stampMarkers).toBe(3)
  })
})

// =============================================================================
// The walk itself — what the floors exist to notice going blind
// =============================================================================

describe('the page walk', () => {
  test('finds stamps nested arbitrarily deep, through arrays and object values', () => {
    const deep = {
      id: 'fixture',
      components: [
        {
          children: [{ children: [{ children: [{ props: { 'data-design-kit-type': 'card' } }] }] }],
        },
      ],
    }
    const audited = auditPage(deep)
    expect(audited.stamped).toEqual(['card'])
    expect(audited.stampMarkers).toBe(1)
    expect(audited.nodes).toBeGreaterThan(4)
  })

  test('descends through nested ARRAYS, the shape every `SCENE_TYPES.map()` stamp arrives in', () => {
    const mapped = {
      id: 'fixture',
      components: [[[{ props: { 'data-design-kit-type': 'card' } }]]],
    }
    expect(auditPage(mapped).stamped).toEqual(['card'])
  })

  test('counts marker OCCURRENCES, not distinct names — the floors read occurrences', () => {
    const repeated = {
      components: [
        { props: { 'data-design-kit-type': 'card' } },
        { props: { 'data-design-kit-type': 'card' } },
      ],
    }
    const audited = auditPage(repeated)
    expect(audited.stamped).toEqual(['card'])
    expect(audited.stampMarkers).toBe(2)
  })

  test('ignores a non-string stamp value rather than reading it as a name', () => {
    const odd = { components: [{ props: { 'data-design-kit-type': 42 } }] }
    const audited = auditPage(odd)
    expect(audited.stamped).toEqual([])
    expect(audited.stampMarkers).toBe(0)
  })

  test('a page with no stamps is clean, and reports as carrying none', () => {
    const result = auditKitStamps({
      pages: [{ id: 'fixture', components: [{ type: 'card' }] }],
      catalogued: CATALOGUE,
    })
    expect(result.findings).toEqual([])
    expect(result.stampedPages).toBe(0)
    expect(result.stampMarkers).toBe(0)
  })

  test('counts stamped PAGES, not stamped elements — the page floor reads pages', () => {
    const result = auditKitStamps({
      pages: [pageOf(['card', 'text']), pageOf(['link']), { id: 'bare', components: [] }],
      catalogued: CATALOGUE,
    })
    expect(result.stampedPages).toBe(2)
    expect(result.stampMarkers).toBe(3)
    expect(result.pages).toBe(3)
  })

  test('a page names itself by `id`, falling back to `path`, so a finding is findable', () => {
    const byPath = auditKitStamps({
      pages: [
        {
          path: '/design-system/ui-kit/:type',
          components: [{ props: { 'data-design-kit-type': 'nonsense' } }],
        },
      ],
      catalogued: CATALOGUE,
    })
    expect(byPath.findings[0]?.page).toBe('/design-system/ui-kit/:type')
  })
})
