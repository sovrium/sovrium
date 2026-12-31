/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  changedFiles,
  checkIdOrder,
  flattenTree,
  hashTree,
  importChangesOf,
  slotGroupOf,
  stampedIdsOf,
  toolFileOf,
  writtenBytesOf,
  type TreeNode,
} from './round-trip-gates'

const P = 'settings:/components/0'

/** The EXPORT-012 shape: a placement with a default-slot child and an `actions` slot child. */
const SLOTTED: readonly TreeNode[] = [
  {
    id: P,
    children: [{ id: `${P}/children/0` }, { id: `${P}/slots/actions/0` }],
  },
  { id: 'settings:/components/1' },
]

const stamp = (id: string, inner = ''): string => `<div data-sovrium-id="${id}">${inner}</div>`

describe('stampedIdsOf', () => {
  test('reads stamps in document order with their nearest stamped parent', () => {
    const html = stamp(P, `<p>${stamp(`${P}/children/0`)}</p>${stamp(`${P}/slots/actions/0`)}`)
    expect(stampedIdsOf(html)).toEqual([
      { id: P, parent: null },
      { id: `${P}/children/0`, parent: P },
      { id: `${P}/slots/actions/0`, parent: P },
    ])
  })

  test('a void stamped element is a leaf, never a parent of what follows', () => {
    const html = `<img data-sovrium-id="a:/components/0"><div data-sovrium-id="a:/components/1"></div>`
    expect(stampedIdsOf(html).map((n) => n.parent)).toEqual([null, null])
  })
})

describe('slotGroupOf', () => {
  test('names the ordered group of a child under its parent', () => {
    expect(slotGroupOf(null, 'home:/components/2')).toBe('components')
    expect(slotGroupOf(P, `${P}/children/1`)).toBe('children')
    expect(slotGroupOf(P, `${P}/slots/actions/0`)).toBe('slots/actions')
    expect(slotGroupOf(P, 'other:/components/0')).toBe('foreign:other:/components/0')
  })
})

describe('checkIdOrder (G5)', () => {
  test('a drawing that stamps the tree in order is clean', () => {
    const html =
      stamp(P, stamp(`${P}/children/0`) + stamp(`${P}/slots/actions/0`)) +
      stamp('settings:/components/1')
    expect(checkIdOrder(SLOTTED, stampedIdsOf(html))).toEqual([])
  })

  test('two slots of one parent may come in either order (EXPORT-012)', () => {
    const html =
      stamp(P, stamp(`${P}/slots/actions/0`) + stamp(`${P}/children/0`)) +
      stamp('settings:/components/1')
    expect(checkIdOrder(SLOTTED, stampedIdsOf(html))).toEqual([])
  })

  test('siblings of one group out of tree order are an order finding', () => {
    const html =
      stamp('settings:/components/1') +
      stamp(P, stamp(`${P}/children/0`) + stamp(`${P}/slots/actions/0`))
    const findings = checkIdOrder(SLOTTED, stampedIdsOf(html))
    expect(findings.map((f) => f.kind)).toEqual(['order'])
    expect(findings[0]?.id).toBe('settings:/components/1')
  })

  test('a node the drawing does not stamp is reported once, as missing', () => {
    const html = stamp(P, stamp(`${P}/slots/actions/0`)) + stamp('settings:/components/1')
    expect(checkIdOrder(SLOTTED, stampedIdsOf(html))).toEqual([
      { kind: 'missing', id: `${P}/children/0`, detail: 'in the tree, not stamped' },
    ])
  })

  test('a stamp outside the tree, a duplicate and a wrong parent are each named', () => {
    const html =
      stamp(P, stamp(`${P}/children/0`)) +
      stamp(`${P}/slots/actions/0`) +
      stamp('settings:/components/1') +
      stamp('settings:/components/1') +
      stamp('settings:/components/9')
    const kinds = checkIdOrder(SLOTTED, stampedIdsOf(html)).map((f) => `${f.kind} ${f.id}`)
    expect(kinds).toContain('extra settings:/components/9')
    expect(kinds).toContain('duplicate settings:/components/1')
    expect(kinds).toContain(`parent ${P}/slots/actions/0`)
  })

  test('flattenTree is pre-order with parents', () => {
    expect(flattenTree(SLOTTED).map((n) => `${n.id}<${String(n.parent)}`)).toEqual([
      `${P}<null`,
      `${P}/children/0<${P}`,
      `${P}/slots/actions/0<${P}`,
      'settings:/components/1<null',
    ])
  })
})

describe('the null import', () => {
  test('an unchanged report has no change fields; matched and ignored do not count', () => {
    const report = {
      pages: [
        { name: 'home', matched: ['home:/components/0'], ignored: ['x'], moved: [], added: [] },
      ],
    }
    expect(importChangesOf(report)).toEqual([])
  })

  test('every non-empty change field is named with its page and count', () => {
    const report = {
      pages: [
        { name: 'home', removed: ['a'], changes: [] },
        { name: 'about', added: ['b', 'c'], translations: ['t'] },
      ],
    }
    expect(importChangesOf(report)).toEqual([
      'home.removed (1)',
      'about.added (2)',
      'about.translations (1)',
    ])
  })

  test('a report without pages is itself a finding', () => {
    expect(importChangesOf({})).toEqual(['the report has no `pages` array'])
  })

  test('written bytes are read off the --write report', () => {
    expect(writtenBytesOf({ written: { config: 'app.yaml', bytes: 0 } })).toBe(0)
    expect(writtenBytesOf({ written: { bytes: 5606 } })).toBe(5606)
    expect(writtenBytesOf({})).toBeUndefined()
  })
})

describe('hashTree / changedFiles', () => {
  test('a write, an addition and a deletion are all seen, dot-files included', () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-round-trip-hash-'))
    try {
      mkdirSync(join(root, '.hidden'))
      writeFileSync(join(root, 'app.yaml'), 'name: a\n')
      writeFileSync(join(root, '.hidden', 'x'), '1')
      const before = hashTree(root)
      writeFileSync(join(root, 'app.yaml'), 'name: b\n')
      writeFileSync(join(root, 'home.page.json'), '{}')
      rmSync(join(root, '.hidden', 'x'))
      expect(changedFiles(before, hashTree(root))).toEqual([
        '- .hidden/x',
        '~ app.yaml',
        '+ home.page.json',
      ])
      expect(changedFiles(before, before)).toEqual([])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('toolFileOf', () => {
  test('names the canvas folder, the pages folder and the one Penpot file', () => {
    expect(toolFileOf('/b', 'claude-design', [])).toBe('/b/adapters/claude-design/canvas')
    expect(toolFileOf('/b', 'figma', [])).toBe('/b/adapters/figma/pages')
    expect(toolFileOf('/b', 'penpot', ['app.penpot', 'README.md'])).toBe(
      '/b/adapters/penpot/app.penpot'
    )
    expect(toolFileOf('/b', 'penpot', ['a.penpot', 'b.penpot'])).toBeUndefined()
  })
})
