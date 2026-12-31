/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { CONSOLE_BLOCK_COPIES } from '../lib/drift/console-block-copies'
import {
  MARKER,
  readMarkers,
  buildBlockTree,
  subtreeAt,
  copyParams,
  evaluateCopies,
  hash12,
  maskBindings,
  readCopyTree,
  runConsoleBlockParity,
  treeDiff,
  type Tree,
} from './check-console-block-parity'

const BLOCK: Tree = {
  type: 'card',
  children: [{ type: 'text', content: 'Members', dataSource: { table: 'users' } }],
}
const PATHS = ['children.*.dataSource', 'children.*.content']

const copy = (hash: string) => ({
  file: 'src/admin/config/pages/x.ts',
  exportName: 'members',
  block: 'members-card',
  version: '0.40.0',
  hash,
  bindingPaths: PATHS,
})

const dashCopy = (hash: string) => ({ ...copy(hash), block: 'dash', version: '0.37.0' })

describe('Console Block Parity', () => {
  test('the registry holds copies, and an empty one is a floor that throws', async () => {
    expect(CONSOLE_BLOCK_COPIES.length).toBeGreaterThanOrEqual(1)
    await expect(runConsoleBlockParity([])).rejects.toThrow(/registry is empty/)
  })

  test('one marker regex reads the TS copy and the installed YAML', () => {
    expect(
      MARKER.exec('// sovrium-library: block/members-card@0.40.0#0123456789ab')?.slice(1)
    ).toEqual(['members-card', '0.40.0', '0123456789ab'])
    expect(MARKER.exec('# sovrium-library: block/x@1.2.3')?.slice(1, 3)).toEqual(['x', '1.2.3'])
  })

  test('the reader takes a literal and throws on anything else', () => {
    const text = "export const members = { type: 'card', children: [{ n: -1, ok: true }] }"
    expect(readCopyTree('x.ts', text, 'members')).toEqual({
      type: 'card',
      children: [{ n: -1, ok: true }],
    })
    expect(() => readCopyTree('x.ts', 'const members = { ...base }', 'members')).toThrow()
    expect(() => readCopyTree('x.ts', 'const members = make()', 'members')).toThrow(/not a literal/)
  })

  test('an export bound to a sibling `.json` default import is read from that file', () => {
    const text =
      "import template from './x.template.json'\n" +
      'export const members = template as unknown as Template'
    const read: string[] = []
    const tree = readCopyTree('src/c/x.ts', text, 'members', (path) => {
      read.push(path)
      return '{ "type": "card", "children": [] }'
    })
    expect(read).toEqual(['src/c/x.template.json'])
    expect(tree).toEqual({ type: 'card', children: [] })
    // Any other identifier is still not a literal.
    expect(() =>
      readCopyTree('x.ts', 'const base = {}\nexport const members = base', 'members', () => '{}')
    ).toThrow(/not a literal/)
  })

  test('every registered `copyAt` is a plain dotted path (the live gate resolves it)', () => {
    const rows = CONSOLE_BLOCK_COPIES.filter((row) => row.copyAt !== undefined)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.copyAt).not.toMatch(/\*|^$|\.\./)
    }
  })

  test('bindings are dropped on both sides; structure is not', () => {
    const bound: Tree = {
      type: 'card',
      children: [{ type: 'text', content: 'Utilisateurs', dataSource: { table: 'members' } }],
    }
    expect(treeDiff(maskBindings(bound, PATHS), maskBindings(BLOCK, PATHS))).toEqual([])
    const restyled: Tree = { type: 'card', children: [{ type: 'badge', content: 'x' }] }
    expect(treeDiff(maskBindings(restyled, PATHS), maskBindings(BLOCK, PATHS))).toEqual([
      '$.children[0].type',
    ])
  })

  test('a key the copy adds AT a binding path agrees; elsewhere it differs', () => {
    const paths = [...PATHS, 'children.*.data-testid', 'groups']
    const withTestId: Tree = {
      type: 'card',
      children: [
        { type: 'text', content: 'x', dataSource: { table: 'u' }, 'data-testid': 'members' },
      ],
    }
    const demo: Tree = { ...(BLOCK as Record<string, Tree>), groups: [{ label: 'Demo' }] }
    expect(treeDiff(maskBindings(withTestId, paths), maskBindings(demo, paths))).toEqual([])
    const extra: Tree = {
      type: 'card',
      children: [{ type: 'text', content: 'x', dataSource: { table: 'u' }, variant: 'muted' }],
    }
    expect(treeDiff(maskBindings(extra, paths), maskBindings(BLOCK, paths))).toEqual([
      '$.children[0].variant',
    ])
  })

  test('a wildcard drops the key under every element; an index path masks, keeping length', () => {
    const two: Tree = { items: [{ id: 'a', k: 1 }, { k: 2 }] }
    expect(maskBindings(two, ['items.*.id'])).toEqual({ items: [{ k: 1 }, { k: 2 }] })
    expect(maskBindings(two, ['items.1'])).toEqual({ items: [{ id: 'a', k: 1 }, '<binding>'] })
    expect(
      treeDiff(maskBindings({ items: [1] }, ['items.*']), maskBindings(two, ['items.*']))
    ).toEqual(['$.items[1]'])
  })

  test('a faithful copy passes; a moved block and a wrong marker fail', () => {
    const hash = hash12(maskBindings(BLOCK, PATHS))
    const marker = { block: 'members-card', version: '0.40.0', hash }
    expect(
      evaluateCopies([{ copy: copy(hash), markers: [marker], copyTree: BLOCK, blockTree: BLOCK }])
        .ok
    ).toBe(true)
    const moved = evaluateCopies([
      {
        copy: copy('aaaaaaaaaaaa'),
        markers: [{ ...marker, hash: 'aaaaaaaaaaaa' }],
        copyTree: BLOCK,
        blockTree: BLOCK,
      },
    ])
    expect(moved.report).toContain('(d) CURRENT')
    const unmarked = evaluateCopies([
      { copy: copy(hash), markers: [], copyTree: BLOCK, blockTree: BLOCK },
    ])
    expect(unmarked.report).toContain('(a) MARKER')
    const gone = evaluateCopies([
      { copy: copy(hash), markers: [marker], copyTree: BLOCK, blockTree: undefined },
    ])
    expect(gone.report).toContain('does not ship')
  })

  test('a row with params builds the param-dependent child over the declared defaults', () => {
    const entry = {
      kind: 'block',
      slug: 'login-x',
      params: [
        { name: 'providers', description: 'p', type: 'string', default: '' },
        { name: 'columns', description: 'c', type: 'number', default: 1 },
      ],
      build: ({ params }: { readonly params: Readonly<Record<string, unknown>> }) => ({
        type: 'form',
        columns: params['columns'] ?? null,
        children:
          typeof params['providers'] === 'string' && params['providers'] !== ''
            ? [{ type: 'button', content: params['providers'] }, { type: 'separator' }]
            : [],
      }),
    } as unknown as Parameters<typeof buildBlockTree>[0]
    const row = { ...copy('x'), block: 'login-x' }
    expect(buildBlockTree(entry, row)).toEqual({ type: 'form', columns: null, children: [] })
    expect(buildBlockTree(entry, { ...row, params: { providers: 'github' } })).toEqual({
      type: 'form',
      columns: 1,
      children: [{ type: 'button', content: 'github' }, { type: 'separator' }],
    })
    expect(() => copyParams(entry.params, { nope: '1' }, 'w')).toThrow(/no parameter "nope"/)
    expect(() => copyParams(entry.params, { columns: 'two' }, 'w')).toThrow(/expects a number/)
    expect(copyParams(entry.params, { columns: '3' }, 'w')).toEqual({ providers: '', columns: 3 })
  })

  test('a row with `at` compares and hashes the subtree it names, bindings relative to it', () => {
    const shell: Tree = {
      type: 'sidebar-inset',
      children: [
        { type: 'header' },
        {
          type: 'grid',
          children: [
            { type: 'card', content: 'Revenue', props: { 'data-testid': 'a' } },
            { type: 'card', content: 'Users' },
          ],
        },
      ],
    }
    const entry = {
      kind: 'block',
      slug: 'dashboard-x',
      params: [],
      build: () => shell,
    } as unknown as Parameters<typeof buildBlockTree>[0]
    const row = {
      ...copy('x'),
      block: 'dashboard-x',
      at: 'children.1.children.0',
      bindingPaths: ['content', 'props'],
    }
    const card = buildBlockTree(entry, row)
    expect(card).toEqual({ type: 'card', content: 'Revenue', props: { 'data-testid': 'a' } })
    const hash = hash12(maskBindings(card, row.bindingPaths))
    const marker = { block: 'dashboard-x', version: '0.40.0', hash }
    const tile = (content: string): Tree => ({ type: 'card', content })
    expect(
      evaluateCopies(
        ['Tables', 'Users'].map((c) => ({
          copy: { ...row, hash },
          markers: [marker],
          copyTree: tile(c),
          blockTree: card,
        }))
      ).ok
    ).toBe(true)
    expect(() => buildBlockTree(entry, { ...row, at: 'children.2' })).toThrow(/does not resolve/)
    expect(() => subtreeAt(shell, 'children.x', 'w')).toThrow(/does not resolve/)
    expect(() => subtreeAt(shell, 'children.*', 'w')).toThrow(/wildcard/)
  })

  test('(a) passes when ANY marker line of the file matches; none lists the lines found', () => {
    const text = [
      '// sovrium-library: block/dash@0.37.0#aaaaaaaaaaaa',
      'export const a = { type: "x" }',
      '// sovrium-library: block/dash@0.37.0#bbbbbbbbbbbb',
      'export const b = { type: "x" }',
    ].join('\n')
    const markers = readMarkers(text)
    expect(markers.map((m) => m.hash)).toEqual(['aaaaaaaaaaaa', 'bbbbbbbbbbbb'])
    const tree: Tree = { type: 'x' }
    const reading = (hash: string) => ({
      copy: dashCopy(hash),
      markers,
      copyTree: tree,
      blockTree: tree,
    })
    const second = evaluateCopies([reading('bbbbbbbbbbbb')])
    expect(second.report).not.toContain('(a) MARKER')
    const none = evaluateCopies([reading('cccccccccccc')])
    expect(none.report).toContain('(a) MARKER: no marker line')
    expect(none.report).toContain('block/dash@0.37.0#aaaaaaaaaaaa, block/dash@0.37.0#bbbbbbbbbbbb')
  })
})
