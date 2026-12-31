/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  canvasBoardFilesOf,
  canvasFontPath,
  canvasNamespaceOf,
  claudeDesignCanvasFiles,
  CLAUDE_DESIGN_CANVAS_DIR,
  type ClaudeDesignCanvasInput,
} from './claude-design-canvas-export'

const HASH = 'a'.repeat(64)

const INPUT: ClaudeDesignCanvasInput = {
  appName: 'Harbour Desk',
  routes: [
    { name: 'dashboard', path: '/dashboard' },
    { name: 'records', path: '/records/:table' },
  ],
  tokens: '{"color":{}}\n',
  stylesheet: "@font-face{src:url('../fonts/geist.woff2')}\n.animate-fadeIn{}\n",
  pages: [
    {
      tree: {
        format: 'sovrium.design-system.page-tree',
        version: 1,
        page: 'dashboard',
        nodes: [
          {
            id: 'dashboard:/components/0',
            key: 'kpi-row',
            type: 'flex',
            layout: { gap: { value: '1rem', token: 'spacing.4' } },
            children: [
              {
                id: 'dashboard:/components/0/children/0',
                type: 'button',
                variant: 'outline',
                content: 'Export CSV',
                children: [],
              },
            ],
          },
          { id: 'dashboard:/components/1', type: 'text', children: [] },
          { id: 'dashboard:/components/2', type: 'table', locked: 'island', children: [] },
        ],
      },
      exported: [
        { id: 'dashboard:/components/0', key: 'kpi-row', contentHash: HASH },
        { id: 'dashboard:/components/0/children/0', contentHash: HASH },
        { id: 'dashboard:/components/1', contentHash: HASH },
        { id: 'dashboard:/components/2', contentHash: HASH },
      ],
      body: [
        '<div class="flex gap-4" data-testid="flex" data-component-type="flex" data-sovrium-id="dashboard:/components/0">',
        '<button class="btn" data-variant="outline" onclick="go()" data-sovrium-id="dashboard:/components/0/children/0">Export CSV</button>',
        '</div>',
        '<p class="animate-fadeIn text-sm" data-translation-key="x" data-sovrium-id="dashboard:/components/1">Welcome back, $currentUser.name</p>',
        '<a href="/settings">Settings</a><img src="https://cdn.example.com/x.png"><script>alert(1)</script>',
        '<table data-sovrium-id="dashboard:/components/2"><tr><td>Sample</td></tr></table>',
      ].join(''),
    },
  ],
}

/** The canvas index written for {@link INPUT} with measured heights. */
const indexOf = (heights: readonly (number | undefined)[]) =>
  JSON.parse(
    claudeDesignCanvasFiles({ ...INPUT, heights }).find((file) => file.path.endsWith('canvas.json'))
      ?.content ?? '{}'
  ) as {
    readonly boards: Readonly<Record<string, { readonly h: number }>>
    readonly notes: Readonly<Record<string, { readonly text: string }>>
  }

const fileOf = (path: string): string => {
  const file = claudeDesignCanvasFiles(INPUT).find(
    (candidate) => candidate.path === `${CLAUDE_DESIGN_CANVAS_DIR}/${path}`
  )
  if (file === undefined) throw new Error(`no ${path}`)
  return file.content
}

describe('claudeDesignCanvasFiles', () => {
  test('writes the index, one board per page, the stylesheet and the installed tokens', () => {
    expect(claudeDesignCanvasFiles(INPUT).map((file) => file.path)).toEqual([
      `${CLAUDE_DESIGN_CANVAS_DIR}/canvas.json`,
      `${CLAUDE_DESIGN_CANVAS_DIR}/dashboard/Dashboard.dc.html`,
      `${CLAUDE_DESIGN_CANVAS_DIR}/pages.css`,
      `${CLAUDE_DESIGN_CANVAS_DIR}/sovrium-export.json`,
      `${CLAUDE_DESIGN_CANVAS_DIR}/ds/harbour-desk/tokens.json`,
    ])
  })

  test('the index is version 3, names its design system, and carries no clock', () => {
    const text = fileOf('canvas.json')
    expect(text.endsWith('}')).toBe(true)
    expect(text.split('\n')[1]).toBe(' "v": 3,')
    const index = JSON.parse(text) as Record<string, unknown>
    expect(index['pages']).toEqual([{ id: 'dashboard', name: 'dashboard' }])
    expect(index['boards']).toEqual({
      'dashboard/Dashboard.dc.html': {
        x: 0,
        y: 120,
        w: 1280,
        h: 544,
        title: 'Harbour Desk · dashboard',
        page: 'dashboard',
        expand: 'fill',
      },
    })
    expect(index['designSystems']).toEqual([
      {
        title: 'Harbour Desk',
        namespace: 'harbour-desk',
        artifact: null,
        version: null,
        copiedAt: '1970-01-01T00:00:00Z',
      },
    ])
    expect(claudeDesignCanvasFiles(INPUT)).toEqual(claudeDesignCanvasFiles(INPUT))
  })

  test('stamps every tree node with its type, id and only the fields the tree sets', () => {
    const board = fileOf('dashboard/Dashboard.dc.html')
    expect(board).toContain('<x-dc>')
    expect(board).toContain('<script src="./support.js"></script>')
    expect(board).toContain(
      'data-kit="flex" data-sovrium-id="dashboard:/components/0" data-kit-layout="gap-4"'
    )
    expect(board).toContain(
      'data-kit="button" data-sovrium-id="dashboard:/components/0/children/0" data-kit-variant="outline" data-kit-content>Export CSV'
    )
    expect(board).toContain(
      'data-kit="table" data-sovrium-id="dashboard:/components/2" data-kit-locked="island"'
    )
    expect([...board.matchAll(/data-sovrium-id="([^"]+)"/g)].map((match) => match[1])).toEqual([
      'dashboard:/components/0',
      'dashboard:/components/0/children/0',
      'dashboard:/components/1',
      'dashboard:/components/2',
    ])
  })

  test('draws nothing Sovrium-specific, nothing that runs and nothing from the network', () => {
    const board = fileOf('dashboard/Dashboard.dc.html')
    for (const forbidden of [
      '$currentUser',
      'onclick',
      'data-testid',
      'data-translation-key',
      'data-component-type',
      'animate-fadeIn',
      'alert(1)',
      'cdn.example.com',
    ]) {
      expect(board.includes(forbidden), forbidden).toBe(false)
    }
    expect(board).toContain('Welcome back, [name]')
    // A link inside the app leads nowhere, and names its target (no page declares it)
    expect(board).toContain('<a href="#" data-sovrium-href="/settings">Settings</a>')
  })

  test('draws a tree node whose element a board never carries as an empty box in its place', () => {
    const [page] = INPUT.pages
    if (page === undefined) throw new Error('no page')
    const files = claudeDesignCanvasFiles({
      ...INPUT,
      pages: [
        {
          ...page,
          tree: {
            ...page.tree,
            nodes: [{ id: 'dashboard:/components/0', type: 'iframe', children: [] }],
          },
          body: '<iframe class="h-80 w-full" srcdoc="<p>x</p>" title="Preview" data-sovrium-id="dashboard:/components/0"></iframe><iframe src="https://x.example"></iframe>',
        },
      ],
    })
    const board = files.find((file) => file.path.endsWith('Dashboard.dc.html'))?.content ?? ''
    expect(board).toContain(
      '<div class="h-80 w-full" data-kit="iframe" data-sovrium-id="dashboard:/components/0"></div>'
    )
    expect(board.includes('<iframe')).toBe(false)
    expect(board.includes('srcdoc')).toBe(false)
  })

  test('keeps the https source of an image a tree node draws, and drops any other', () => {
    const [page] = INPUT.pages
    if (page === undefined) throw new Error('no page')
    const files = claudeDesignCanvasFiles({
      ...INPUT,
      pages: [
        {
          ...page,
          tree: {
            ...page.tree,
            nodes: [{ id: 'dashboard:/components/0', type: 'image', children: [] }],
          },
          body: '<img src="https://img.example/hero.avif" alt="Hero" data-sovrium-id="dashboard:/components/0"><img src="https://cdn.example.com/x.png"><img src="//cdn.example.com/y.png" data-sovrium-id="dashboard:/components/0">',
        },
      ],
    })
    const board = files.find((file) => file.path.endsWith('Dashboard.dc.html'))?.content ?? ''
    expect(board).toContain('src="https://img.example/hero.avif"')
    expect(board.includes('cdn.example.com')).toBe(false)
  })

  test('sizes a board to its measured height, and caps a taller page with a note', () => {
    const short = indexOf([22])
    expect(Object.values(short.boards).map((board) => board.h)).toEqual([22])
    expect(Object.keys(short.notes)).toEqual(['round-trip', 'section-dashboard'])
    expect(short.notes['round-trip']?.text).toContain('SOVRIUM.md')
    const tall = indexOf([9636])
    expect(Object.values(tall.boards).map((board) => board.h)).toEqual([8000])
    expect(
      Object.values(tall.notes)
        .map((note) => note.text)
        .join()
    ).toContain('dashboard')
    expect(
      Object.values(tall.notes)
        .map((note) => note.text)
        .join()
    ).toContain('9636')
  })

  test('names the fonts where the canvas installs them, and refuses a stylesheet that reaches out', () => {
    expect(fileOf('pages.css')).toContain("url('ds/harbour-desk/fonts/geist.woff2')")
    expect(canvasFontPath('Harbour Desk', 'geist.woff2')).toBe(
      `${CLAUDE_DESIGN_CANVAS_DIR}/ds/harbour-desk/fonts/geist.woff2`
    )
    const online = claudeDesignCanvasFiles({
      ...INPUT,
      stylesheet: '@import url(https://x/y.css);',
    })
    expect(online.some((file) => file.path.endsWith('pages.css'))).toBe(false)
  })
})

describe('canvasNamespaceOf', () => {
  test('is a folder name the canvas format accepts', () => {
    expect(canvasNamespaceOf('Harbour Desk')).toBe('harbour-desk')
    expect(canvasNamespaceOf('__ops')).toBe('ops')
    expect(canvasNamespaceOf('***')).toBe('sovrium')
  })
})

describe('claudeDesignCanvasFiles with state boards', () => {
  const [page] = INPUT.pages
  const withState: ClaudeDesignCanvasInput = {
    ...INPUT,
    pages: [
      {
        ...(page as NonNullable<typeof page>),
        title: 'Overview',
        boards: [
          {
            state: 'tab=history',
            title: 'Overview · tab=history',
            body: (page as NonNullable<typeof page>).body,
            exported: (page as NonNullable<typeof page>).exported,
          },
        ],
      },
    ],
    heights: [300, 200],
  }
  const files = claudeDesignCanvasFiles(withState)
  const index = JSON.parse(
    files.find((file) => file.path.endsWith('canvas.json'))?.content ?? '{}'
  ) as {
    readonly boards: Readonly<
      Record<string, { readonly x: number; readonly y: number; readonly title: string }>
    >
  }

  test('a state board sits under its default board, titled with its state', () => {
    expect(index.boards['dashboard/DashboardTabHistory.dc.html']).toMatchObject({
      x: 0,
      y: 500,
      title: 'Overview · tab=history',
    })
    expect(index.boards['dashboard/Dashboard.dc.html']?.title).toBe('Overview')
  })

  test('its root names the state, the default root names none', () => {
    const board = files.find((file) => file.path.endsWith('DashboardTabHistory.dc.html'))
    expect(board?.content).toContain('data-sovrium-state="tab=history"')
    expect(files.find((file) => file.path.endsWith('/Dashboard.dc.html'))?.content).not.toContain(
      'data-sovrium-state'
    )
  })

  test('the board files are named as canvasBoardFilesOf names them', () => {
    expect(canvasBoardFilesOf([{ page: 'dashboard', states: [undefined, 'tab=history'] }])).toEqual(
      [['dashboard/Dashboard.dc.html', 'dashboard/DashboardTabHistory.dc.html']]
    )
  })

  test('a board drawn at any record value is one file inside its page folder, never another board', () => {
    // Record values come from the app's rows, so a board file name must not be steered by them
    const values = ['../../x', '..', '.', 'a/b', '/etc/passwd', 'n\0ul', '..\\..\\y', 'a-b', 'a b']
    const [files = []] = canvasBoardFilesOf([
      { page: 'guide', states: [undefined, ...values.map((value) => `record=${value}`)] },
    ])
    expect(files).toHaveLength(values.length + 1)
    expect(new Set(files).size).toBe(files.length)
    for (const file of files) expect(file).toMatch(/^guide\/[A-Za-z0-9_$]+\.dc\.html$/)
  })
})
