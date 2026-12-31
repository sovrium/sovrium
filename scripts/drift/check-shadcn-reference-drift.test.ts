/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  PENDING_UPSTREAM_ROWS,
  UNUSED_LITERAL_EXEMPTIONS,
  evaluateReferences,
  findStaleExemptions,
  findStalePending,
  listReferences,
  mirroredBlocks,
  referenceFindings,
  referenceNames,
  referencedRows,
  renderListing,
  runShadcnReferenceDrift,
  type ReferenceInput,
} from './check-shadcn-reference-drift'

const row = (
  shadcnName: string,
  literal: string | null,
  status: '1:1' | 'stub' | 'documented'
) => ({
  shadcnName,
  literal,
  status,
  docsUrl: `https://ui.shadcn.com/docs/components/base/${shadcnName.toLowerCase()}`,
})

const input = (over: Partial<ReferenceInput> = {}): ReferenceInput => ({
  rows: [row('Button', 'button', '1:1'), row('Form', 'form', 'stub')],
  fragmentNames: new Set(),
  purposes: {},
  usedLiterals: new Set(),
  citedBlocks: [],
  snapshotBlocks: undefined,
  ...over,
})

const met = (over: Partial<ReferenceInput> = {}): ReferenceInput =>
  input({
    fragmentNames: new Set(['Button']),
    purposes: { button: 'One action, a Button in shadcn terms.' },
    usedLiterals: new Set(['button']),
    ...over,
  })

describe('Shadcn Reference Drift', () => {
  test(
    'enforcing since P10: the real tree passes',
    () => {
      const outcome = runShadcnReferenceDrift()
      expect(outcome.report).not.toContain('report-only')
      expect(outcome.ok).toBe(true)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('the (c) exemptions are empty: every referenced literal is used', () => {
    expect([...UNUSED_LITERAL_EXEMPTIONS.keys()].sort()).toEqual([])
    for (const reason of UNUSED_LITERAL_EXEMPTIONS.values())
      expect(reason.length).toBeGreaterThan(40)
  })

  test('the population excludes the stub and the documented row: 65', () => {
    expect(referencedRows()).toHaveLength(65)
  })

  test('each clause reports the rows that miss it', () => {
    const missing = evaluateReferences(input())
    expect(missing.fragment).toEqual(['Button (button)'])
    expect(missing.term).toEqual(['Button (button)'])
    expect(missing.used).toEqual(['Button (button)'])
  })

  test('a row meeting every clause is not reported', () => {
    const met = evaluateReferences(
      input({
        fragmentNames: new Set(['Button']),
        purposes: { button: 'One action, a Button in shadcn terms.' },
        usedLiterals: new Set(['button']),
      })
    )
    expect([met.fragment, met.term, met.used]).toEqual([[], [], []])
  })

  test('(d) abstains without a snapshot, and flags an unknown block id with one', () => {
    expect(evaluateReferences(input({ citedBlocks: ['login-99'] })).unknownBlocks).toEqual([])
    expect(
      evaluateReferences(
        input({ citedBlocks: ['login-01', 'login-99'], snapshotBlocks: new Set(['login-01']) })
      ).unknownBlocks
    ).toEqual(['login-99'])
  })

  test('--list names each offending row with the source path a content owner edits', () => {
    const catalog = {
      path: 'catalog.ts',
      text: [
        'export const COMPONENT_TYPE_PURPOSES = {',
        "  button: 'One action, stated as a verb.',",
        '}',
        "  parity('Button', 'button', '1:1'),",
      ].join('\n'),
    }
    const fragments = [
      { path: 'a.docs.md', text: '# A\n\n## `link`\n' },
      { path: 'b.docs.md', text: '# B\n\n## `button`\n\nOne action.' },
    ]
    const listing = listReferences(input(), catalog, fragments)
    expect(listing).toEqual({
      fragment: [{ row: 'Button (button)', where: 'b.docs.md:3' }],
      term: [{ row: 'Button (button)', where: 'catalog.ts:2' }],
      used: [{ row: 'Button (button)', where: 'catalog.ts:4' }],
    })
    expect(listReferences(input(), catalog, []).fragment).toEqual([
      { row: 'Button (button)', where: 'no fragment section `button`' },
    ])
    expect(renderListing(listing).split('\n')[0]).toBe(
      '(a) no fragment `Reference: shadcn/ui <Name>` line — 1 row(s)'
    )
  })

  test('a row meeting every clause yields no finding', () => {
    expect(referenceFindings(met(), new Map())).toEqual([])
  })

  test('each missed clause is a finding; an exempt unused literal is not', () => {
    expect(referenceFindings(input(), new Map())).toEqual([
      '(a) Button (button): no fragment `Reference: shadcn/ui` line',
      '(b) Button (button): the purpose line does not name the shadcn term',
      '(c) Button (button): used by no library block or catalogue specimen',
    ])
    expect(
      referenceFindings(met({ usedLiterals: new Set() }), new Map([['button', 'a reason']]))
    ).toEqual([])
  })

  test('an exemption only covers (c): (a) and (b) still fail for an exempt row', () => {
    expect(
      referenceFindings(
        met({ fragmentNames: new Set(), usedLiterals: new Set() }),
        new Map([['button', 'a reason']])
      )
    ).toEqual(['(a) Button (button): no fragment `Reference: shadcn/ui` line'])
  })

  test('a stale exemption fails: its literal is now used, or names no referenced row', () => {
    expect(findStaleExemptions(met(), new Map([['button', 'a reason']]))).toHaveLength(1)
    expect(findStaleExemptions(met(), new Map([['form', 'a stub']]))).toHaveLength(1)
    expect(findStaleExemptions(met(), new Map([['nonexistent', 'a typo']]))).toHaveLength(1)
    expect(referenceFindings(met(), new Map([['button', 'a reason']]))[0]).toStartWith(
      "(c) stale exemption 'button' is now used"
    )
  })

  test('(d) an unknown shadcnBlock id is a finding once the snapshot is read', () => {
    expect(
      referenceFindings(
        met({ citedBlocks: ['login-01', 'login-99'], snapshotBlocks: new Set(['login-01']) }),
        new Map()
      )
    ).toEqual(["(d) shadcnBlock 'login-99': named by none of the snapshot's pinned registries"])
  })

  test('mirrored blocks count the named Blocks once each, not the galleries', () => {
    expect(
      mirroredBlocks(['sidebar-07', 'sidebar-07', 'login-01', 'chart-bar-default', 'calendar-01'])
    ).toEqual(['login-01', 'sidebar-07'])
  })

  test('(e) abstains without a snapshot, and flags an upstream item with no parity row', () => {
    expect(evaluateReferences(met()).unmapped).toEqual([])
    expect(
      evaluateReferences(met({ upstreamUi: ['button', 'form', 'trace', 'trace'] })).unmapped
    ).toEqual(['trace'])
    expect(
      referenceFindings(met({ upstreamUi: ['button', 'trace'] }), new Map(), new Map())
    ).toEqual([
      "(e) upstream 'trace': a base-nova registry:ui item with no SHADCN_PARITY row (catalog.ts)",
    ])
  })

  test('(e) a stub or documented row covers its upstream item', () => {
    expect(evaluateReferences(met({ upstreamUi: ['form'] })).unmapped).toEqual([])
  })

  test('(e) a pending entry silences its item, and fails once stale', () => {
    const pending = new Map([['trace', 'a planned row']])
    expect(referenceFindings(met({ upstreamUi: ['button', 'trace'] }), new Map(), pending)).toEqual(
      []
    )
    expect(findStalePending(met({ upstreamUi: ['button'] }), pending)).toHaveLength(1)
    expect(
      findStalePending(met({ upstreamUi: ['button'] }), new Map([['button', 'has a row']]))
    ).toHaveLength(1)
    expect(findStalePending(met(), pending)).toEqual([])
    expect(referenceFindings(met({ upstreamUi: ['button'] }), new Map(), pending)[0]).toStartWith(
      "(e) stale pending entry 'trace'"
    )
  })

  test('(e) the pending list is empty: the October 2026 arrivals gained their rows', () => {
    expect([...PENDING_UPSTREAM_ROWS.keys()].sort()).toEqual([])
    for (const reason of PENDING_UPSTREAM_ROWS.values()) expect(reason.length).toBeGreaterThan(40)
  })
})

describe('referenceNames', () => {
  test('reads every name a Reference line lists, not only the first', () => {
    expect(referenceNames('Pins. Reference: shadcn/ui Button Group, Item, Popover.')).toEqual([
      'Button Group',
      'Item',
      'Popover',
    ])
    expect(referenceNames('References: shadcn/ui Field, Input Group and Button.')).toEqual([
      'Field',
      'Input Group',
      'Button',
    ])
    expect(referenceNames('Reference: shadcn/ui Item, shadcn/ui Button.')).toEqual([
      'Item',
      'Button',
    ])
  })

  test('stops at prose: a lowercase continuation is not a name', () => {
    expect(
      referenceNames("Reference: shadcn/ui Data Table, its toolbar's faceted filter.")
    ).toEqual(['Data Table'])
    expect(referenceNames('A table. Reference: shadcn/ui Table.\nMore prose.')).toEqual(['Table'])
    expect(
      referenceNames('Reference: shadcn/ui Code Block; the copy control is shadcn/ui Button.')
    ).toEqual(['Code Block'])
    expect(
      referenceNames(
        'Reference: shadcn/ui Sonner, which it prefers to (Reference: shadcn/ui Toast).'
      )
    ).toEqual(['Sonner', 'Toast'])
  })
})
