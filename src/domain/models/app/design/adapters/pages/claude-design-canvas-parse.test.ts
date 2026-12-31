/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  CLAUDE_DESIGN_CANVAS_DIR,
  claudeDesignCanvasFiles,
  type ClaudeDesignCanvasInput,
} from './claude-design-canvas-export'
import { fromClaudeDesignCanvas, isClaudeDesignCanvas } from './claude-design-canvas-parse'
import type { ImportSource } from '@/domain/models/app/design/adapters/import/canonical-tokens-service'

const HASH = 'b'.repeat(64)

/** The classes the board draws that are no layout, named on their node. */
const UNREAD_CLASSES = [
  'the class flex is not one the import reads',
  'the class btn is not one the import reads',
]
const SPACING = { '4': '1rem', '6': '1.5rem', '8': '2rem' }

const TREE: ClaudeDesignCanvasInput['pages'][number]['tree'] = {
  format: 'sovrium.design-system.page-tree',
  version: 1,
  page: 'dashboard',
  nodes: [
    {
      id: 'dashboard:/components/0',
      key: 'kpi-row',
      type: 'flex',
      layout: { direction: { value: 'row' }, gap: { value: '1rem', token: 'spacing.4' } },
      responsive: { md: { gap: { value: '2rem', token: 'spacing.8' } } },
      children: [
        {
          id: 'dashboard:/components/0/children/0',
          key: 'open',
          type: 'card',
          locked: 'template',
          children: [],
        },
        {
          id: 'dashboard:/components/0/children/1',
          key: 'done',
          type: 'card',
          locked: 'template',
          children: [],
        },
      ],
    },
    {
      id: 'dashboard:/components/1',
      type: 'button',
      variant: 'outline',
      size: 'sm',
      content: 'Export CSV',
      children: [],
    },
    { id: 'dashboard:/components/2', type: 'text', children: [] },
  ],
}

const BODY = [
  '<div class="flex flex-row gap-4 md:gap-8" data-sovrium-id="dashboard:/components/0">',
  '<div class="card" data-sovrium-id="dashboard:/components/0/children/0"><p>Open</p></div>',
  '<div class="card" data-sovrium-id="dashboard:/components/0/children/1"><p>Done</p></div>',
  '</div>',
  '<button class="btn gap-1 items-center" data-sovrium-id="dashboard:/components/1"><svg></svg>Export CSV</button>',
  '<p data-sovrium-id="dashboard:/components/2">Welcome back, $currentUser.name</p>',
].join('')

/** The canvas folder as the source reader hands it over: paths relative to the folder. */
const canvasSource = (
  edit: (board: string) => string = (board) => board,
  drawn: { readonly recordTexts?: boolean } = {}
): ImportSource => ({
  entry: undefined,
  files: claudeDesignCanvasFiles({
    ...drawn,
    appName: 'harbour-desk',
    routes: [{ name: 'dashboard', path: '/dashboard' }],
    tokens: '{}',
    stylesheet: '',
    pages: [
      {
        tree: TREE,
        exported: [
          { id: 'dashboard:/components/0', key: 'kpi-row', contentHash: HASH },
          { id: 'dashboard:/components/0/children/0', key: 'open', contentHash: HASH },
          { id: 'dashboard:/components/0/children/1', key: 'done', contentHash: HASH },
          { id: 'dashboard:/components/1', contentHash: HASH },
          { id: 'dashboard:/components/2', contentHash: HASH },
        ],
        body: BODY,
      },
    ],
  }).map((file) => {
    const path = file.path.slice(CLAUDE_DESIGN_CANVAS_DIR.length + 1)
    return { path, text: path.endsWith('.dc.html') ? edit(file.content) : file.content }
  }),
})

const onlyPage = (source: ImportSource) => {
  const parsed = fromClaudeDesignCanvas(source, {
    spacing: SPACING,
    kitTypes: new Set(['card', 'button', 'text', 'flex']),
  })
  expect(parsed.refused).toEqual([])
  expect(parsed.pages).toHaveLength(1)
  return parsed.pages[0] as NonNullable<(typeof parsed.pages)[number]>
}

/** A board with its two cards swapped, as a designer's drag leaves it. */
const swapped = (board: string): string => {
  const first = /<div class="card"[^>]*children\/0"[^>]*>.*?<\/div>/.exec(board)?.[0] ?? ''
  const second = /<div class="card"[^>]*children\/1"[^>]*>.*?<\/div>/.exec(board)?.[0] ?? ''
  return board.replace(`${first}${second}`, `${second}${first}`)
}

/** A board drawing its first card twice, as a container repeating over a list draws it. */
const repeated = (board: string): string => {
  const card = /<div class="card"[^>]*children\/0"[^>]*>.*?<\/div>/.exec(board)?.[0] ?? ''
  return board.replace(card, `${card}${card}`)
}

/** A board whose third node prints the engine version, drawn as `text`. */
const printed = (text: string) => (board: string) =>
  board
    .replace(
      'data-sovrium-id="dashboard:/components/2"',
      'data-sovrium-id="dashboard:/components/2" data-sovrium-bind="Built with Sovrium v$app.engineVersion"'
    )
    .replace('Welcome back, [name]', text)

/** A board with rewritten copy and a properties-panel style on the KPI row. */
const rewrittenBoard = (board: string): string =>
  board
    .replace('>Export CSV<', '>Download CSV<')
    .replace(
      'data-kit-layout="flex-row gap-4 md:gap-8"',
      'data-kit-layout="flex-row gap-4 md:gap-8" style="gap: 24px; padding: 13px; color: red"'
    )

/** A board with a kit node, an unknown kit name and freeform text added. */
const boardWithAdditions = (board: string): string =>
  board.replace(
    '</main>',
    '<button data-kit="button">New</button><div data-kit="sparkle">x</div><p>freeform note</p></main>'
  )

/** A canvas index naming the given boards. */
const canvasIndexOf = (boards: Record<string, unknown>) => ({
  path: 'canvas.json',
  text: JSON.stringify({ v: 3, boards }),
})

describe('isClaudeDesignCanvas', () => {
  test('knows a canvas by its version 3 index, or a lone board by its <x-dc>', () => {
    const source = canvasSource()
    expect(isClaudeDesignCanvas(source)).toBe(true)
    const board = source.files.find((file) => file.path.endsWith('.dc.html'))
    expect(board).toBeDefined()
    expect(
      isClaudeDesignCanvas({ entry: board?.path, files: board === undefined ? [] : [board] })
    ).toBe(true)
    expect(
      isClaudeDesignCanvas({
        entry: 'notes.json',
        files: [{ path: 'notes.json', text: '{"v":2}' }],
      })
    ).toBe(false)
  })
})

describe('fromClaudeDesignCanvas', () => {
  test('reads an unedited canvas back into the tree it was drawn from, with the text a bound node shows', () => {
    const page = onlyPage(canvasSource())
    // The button's class list is read as its own: what an unedited export draws, the merge sets aside.
    const button = { gap: { value: '0.25rem' }, align: { value: 'center' } }
    expect(page.tree).toEqual({
      ...TREE,
      nodes: TREE.nodes.map((node, index) =>
        index === 2
          ? { ...node, content: 'Welcome back, [name]' }
          : index === 1
            ? { ...node, layout: button }
            : node
      ),
    })
    expect(page.stamped).toBe(true)
    expect(page.exported).toHaveLength(5)
    expect(page.offScale.map((finding) => finding.detail)).toEqual(UNREAD_CLASSES)
    expect(page.notAKitComponent).toEqual([])
  })

  test('on a canvas drawn from a seed, a bound text still the one drawn is unread, an edited one read', () => {
    const drawn = canvasSource(undefined, { recordTexts: true })
    expect(onlyPage(drawn).tree.nodes[2]?.content).toBeUndefined()
    const edited = canvasSource((board) => board.replace('Welcome back, [name]', 'Hello there'), {
      recordTexts: true,
    })
    expect(onlyPage(edited).tree.nodes[2]?.content).toBe('Hello there')
  })

  test('reads every copy a repeat draws of one node as that one node', () => {
    const row = onlyPage(canvasSource(repeated)).tree.nodes[0]
    expect(row?.children.map((child) => child.key)).toEqual(['open', 'done'])
  })

  test('reads a line printing the engine version as drawn by any engine, another wording as an edit', () => {
    expect(
      onlyPage(canvasSource(printed('Built with Sovrium v0.1.0'))).tree.nodes[2]?.content
    ).toBeUndefined()
    expect(onlyPage(canvasSource(printed('Built by hand'))).tree.nodes[2]?.content).toBe(
      'Built by hand'
    )
  })

  test('reads a reorder as the new drawing order', () => {
    const row = onlyPage(canvasSource(swapped)).tree.nodes[0]
    expect(row?.children.map((child) => child.key)).toEqual(['done', 'open'])
  })

  test('reads rewritten copy, a designer layout on the scale and one off it as drawn, and reports what is no layout', () => {
    const page = onlyPage(canvasSource(rewrittenBoard))
    expect(page.tree.nodes[1]?.content).toBe('Download CSV')
    expect(page.tree.nodes[0]?.layout).toEqual({
      direction: { value: 'row' },
      gap: { value: '1.5rem', token: 'spacing.6' },
      padding: { value: '13px' },
    })
    expect(page.offScale.map((finding) => finding.detail)).toEqual(UNREAD_CLASSES)
    expect(page.paints?.['dashboard:/components/0']).toEqual({ color: { value: 'red' } })
  })

  test('reads a class edit over the stamped layout, a style over both, and names each conflict', () => {
    const page = onlyPage(
      canvasSource((board) =>
        board.replace(
          'class="flex flex-row gap-4 md:gap-8"',
          'class="flex flex-row gap-6 p-8 md:gap-[13px]" style="gap: 2rem"'
        )
      )
    )
    expect(page.tree.nodes[0]?.layout).toEqual({
      direction: { value: 'row' },
      gap: { value: '2rem', token: 'spacing.8' },
      padding: { value: '2rem', token: 'spacing.8' },
    })
    expect(page.tree.nodes[0]?.responsive).toEqual({ md: { gap: { value: '13px' } } })
    expect(page.conflicts).toEqual([
      {
        node: 'dashboard:/components/0',
        property: 'layout.gap',
        kept: 'style',
        overridden: ['class', 'data-kit-layout'],
        value: '2rem',
      },
      {
        node: 'dashboard:/components/0',
        property: 'responsive.md.gap',
        kept: 'class',
        overridden: ['data-kit-layout'],
        value: '13px',
      },
    ])
  })

  test('reads text as a browser shows it, and names an element wrapping it with its colour', () => {
    const page = onlyPage(
      canvasSource((board) =>
        board
          .replace('>Export CSV<', '>\n   Export\n  CSV <')
          .replace(
            'Welcome back, [name]',
            '<span style="color: #6737b7">Welcome back, [name]</span>'
          )
      )
    )
    // The line break and its indentation are re-serialisation; the space typed before `<` is copy.
    expect(page.tree.nodes[1]?.content).toBe('Export CSV ')
    expect(page.notAKitComponent.map((finding) => [finding.node, finding.detail])).toEqual([
      ['dashboard:/components/2', expect.stringContaining('<span>')],
    ])
    expect(page.paints?.['dashboard:/components/2']).toEqual({
      color: { value: '#6737b7', wrapped: true },
    })
  })

  test('gives an added kit node an added id, and reports what is no kit component', () => {
    const page = onlyPage(canvasSource(boardWithAdditions))
    expect(page.tree.nodes.at(-1)).toEqual({
      id: 'dashboard:/added/0',
      type: 'button',
      content: 'New',
      children: [],
    })
    expect(page.notAKitComponent.map((finding) => finding.detail)).toEqual([
      'data-kit="sparkle" is not a kit component',
      '<p> draws "freeform note" outside any kit component',
    ])
  })

  test('reads the rules an added kit node carries, as on an exported one', () => {
    const page = onlyPage(
      canvasSource((board) =>
        board.replace(
          '</main>',
          '<button data-kit="button" data-sovrium-href="/settings">Go</button>' +
            '<p data-kit="text" data-sovrium-bind="Hi $currentUser.name">Hi Ada</p></main>'
        )
      )
    )
    expect(page.rules?.['dashboard:/added/0']).toEqual({ href: '/settings' })
    expect(page.rules?.['dashboard:/added/1']).toEqual({ bind: 'Hi $currentUser.name' })
  })

  test('a stamp is read from the canvas stamp file, not from the board', () => {
    const source = canvasSource()
    expect(source.files.some((file) => file.text.includes('data-sovrium-export'))).toBe(false)
    expect(onlyPage(source).stamped).toBe(true)
  })

  test('a board that lost its stamp is still read, and no node counts as exported', () => {
    const source = canvasSource()
    const page = onlyPage({
      ...source,
      files: source.files.filter((file) => !file.path.endsWith('sovrium-export.json')),
    })
    expect(page.stamped).toBe(false)
    expect(page.exported).toEqual([])
    expect(page.tree.nodes[0]?.key).toBeUndefined()
  })

  test('refuses a board path that climbs out, a missing board, and a page drawn twice', () => {
    const board = canvasSource().files.find((file) => file.path.endsWith('.dc.html'))
    const text = board?.text ?? ''
    const parsed = fromClaudeDesignCanvas({
      entry: undefined,
      files: [
        canvasIndexOf({
          '../etc/passwd.dc.html': {},
          'gone/Gone.dc.html': {},
          'a/A.dc.html': {},
          'b/B.dc.html': {},
        }),
        { path: 'a/A.dc.html', text },
        { path: 'b/B.dc.html', text },
      ],
    })
    expect(parsed.pages).toEqual([])
    expect(parsed.refused.map((finding) => finding.board)).toEqual([
      '../etc/passwd.dc.html',
      'gone/Gone.dc.html',
      'a/A.dc.html',
      'b/B.dc.html',
    ])
  })
})

describe('fromClaudeDesignCanvas, wide boards', () => {
  test('reads a board of a hundred thousand added nodes, each in order and on its own id', () => {
    // Copying the walk's lists per sibling would make this quadratic: past
    // Bun's test timeout here, and minutes for a board near the size bound.
    const added = 100_000
    const source = canvasSource((board) =>
      board.replace('</main>', `${'<button data-kit="button">x</button>'.repeat(added)}</main>`)
    )
    const parsed = fromClaudeDesignCanvas(source, {
      spacing: SPACING,
      kitTypes: new Set(['card', 'button', 'text', 'flex']),
    })
    const nodes = parsed.pages[0]?.tree.nodes ?? []
    expect(nodes).toHaveLength(TREE.nodes.length + added)
    expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length)
  })
})
