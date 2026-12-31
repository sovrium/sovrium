/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { targetsFromPairMap } from './capture-targets'
import { canonicalLiveType } from './stamp-vocabulary'
import { diffSides, type SideStructure } from './structure-report'
import {
  boardFor,
  credentialFor,
  DEFAULT_DATASET,
  isPairMap,
  normalizeMaskList,
  parseRectMask,
  parsePairEntry,
  parseExpectStatus,
  parsePairMap,
  parseRoleCredentials,
  resolveControlledGeometry,
  type MeasuredNode,
  parseSelectorConfig,
  primarySchemeOf,
  contentNodesOf,
  drawnOnlyNodesOf,
  DRAWN_LAYOUT_TYPES,
  formatUnrenderedStampsLine,
  renderedNodesOf,
  stampedNamesOf,
  LAYOUT_WRAPPER_TYPES,
  type ComponentNode,
  schemesOfPair,
} from './template-mode'

const PAIR = {
  board: 'CrmDeals.dc.html',
  frame: 0,
  route: '/',
  viewport: [1280, 900],
  scheme: 'light',
  signIn: 'admin',
  mask: ['[data-proposed]'],
}

describe('isPairMap', () => {
  test('recognises a template pair map by its `pairs` object', () => {
    expect(isPairMap({ pairs: {} })).toBe(true)
  })

  test('never mistakes the console board map for one', () => {
    const consoleMap = JSON.parse(
      readFileSync(join(import.meta.dir, 'board-map.json'), 'utf8')
    ) as unknown
    expect(isPairMap(consoleMap)).toBe(false)
    expect(isPairMap({ pairs: [] })).toBe(false)
    expect(isPairMap(null)).toBe(false)
  })
})

describe('normalizeMaskList', () => {
  test('merges every list, trimmed, de-duplicated in first-seen order', () => {
    expect(
      normalizeMaskList(['[data-proposed]', ' .comment '], ['.comment', 'time', '[data-proposed]'])
    ).toEqual(['[data-proposed]', '.comment', 'time'])
  })

  test('an absent list contributes nothing', () => {
    expect(normalizeMaskList(undefined, [])).toEqual([])
  })

  test('refuses an empty or non-string selector rather than dropping it', () => {
    expect(() => normalizeMaskList(['   '])).toThrow(/non-empty CSS selector/)
    expect(() => normalizeMaskList([3])).toThrow(/mask\[0\]/)
  })
})

describe('parsePairEntry', () => {
  test('applies the documented defaults', () => {
    const pair = parsePairEntry('deals-a', { board: 'B.dc.html', route: '/', viewport: [390, 844] })
    expect(pair).toEqual({
      slug: 'deals-a',
      board: 'B.dc.html',
      route: '/',
      viewport: { width: 390, height: 844 },
      scheme: 'light',
      signIn: 'none',
      mask: [],
      dataset: DEFAULT_DATASET,
    })
  })

  test('carries every optional field it was given', () => {
    const pair = parsePairEntry('deals-b', {
      ...PAIR,
      scheme: 'both',
      darkBoard: 'CrmDealsDark.dc.html',
      darkFrame: 1,
      dataset: 'empty',
      open: '[data-record-id="1"]',
      capture: { dpr: 1 },
    })
    expect(pair.frame).toBe(0)
    expect(pair.darkFrame).toBe(1)
    expect(pair.darkBoard).toBe('CrmDealsDark.dc.html')
    expect(pair.dataset).toBe('empty')
    expect(pair.open).toBe('[data-record-id="1"]')
    expect(pair.capture).toEqual({ dpr: 1 })
    expect(pair.mask).toEqual(['[data-proposed]'])
  })

  test('refuses a board with a directory, which serveBoards would 404', () => {
    expect(() => parsePairEntry('x', { ...PAIR, board: 'crm/CrmDeals.dc.html' })).toThrow(
      /flat file name/
    )
  })

  test('refuses what it cannot use, naming the pair and the key', () => {
    expect(() => parsePairEntry('x', { ...PAIR, route: 'deals' })).toThrow(/`x`.*route/)
    expect(() => parsePairEntry('x', { ...PAIR, viewport: [1280] })).toThrow(/viewport/)
    expect(() => parsePairEntry('x', { ...PAIR, viewport: [1280, 0] })).toThrow(/viewport\[1\]/)
    expect(() => parsePairEntry('x', { ...PAIR, frame: -1 })).toThrow(/frame/)
    expect(() => parsePairEntry('x', { ...PAIR, frame: 1.5 })).toThrow(/frame/)
    expect(() => parsePairEntry('x', { ...PAIR, scheme: 'sepia' })).toThrow(/scheme/)
    expect(() => parsePairEntry('x', { ...PAIR, signIn: 'owner' })).toThrow(/signIn/)
    expect(() => parsePairEntry('x', { ...PAIR, mask: '[data-proposed]' })).toThrow(/mask/)
    expect(() => parsePairEntry('x', { ...PAIR, board: undefined })).toThrow(/no `board`/)
  })
})

describe('parsePairMap', () => {
  test('keeps file order and the map-wide dpr', () => {
    const map = parsePairMap({ dpr: 2, pairs: { b: PAIR, a: PAIR } })
    expect(map.dpr).toBe(2)
    expect(map.pairs.map((p) => p.slug)).toEqual(['b', 'a'])
  })

  test('refuses an empty map and a bad dpr', () => {
    expect(() => parsePairMap({ pairs: {} })).toThrow(/empty/)
    expect(() => parsePairMap({ dpr: 0, pairs: { a: PAIR } })).toThrow(/dpr/)
    expect(() => parsePairMap({ boards: {} })).toThrow(/no `pairs`/)
  })
})

describe('schemes', () => {
  test('a pair is captured only in its own scheme, intersected with the run', () => {
    expect(schemesOfPair('both', ['light', 'dark'])).toEqual(['light', 'dark'])
    expect(schemesOfPair('dark', ['light', 'dark'])).toEqual(['dark'])
    expect(schemesOfPair('dark', ['light'])).toEqual([])
  })

  test('a single-scheme reader opens a both-pair in the requested scheme', () => {
    expect(primarySchemeOf('both', 'dark')).toBe('dark')
    expect(primarySchemeOf('light', 'dark')).toBe('light')
  })

  test('the dark half of a both-pair takes its own board and frame, falling back', () => {
    const pair = { board: 'L', frame: 0, scheme: 'both' as const }
    expect(boardFor(pair, 'dark')).toEqual({ board: 'L', frame: 0 })
    expect(boardFor({ ...pair, darkBoard: 'D', darkFrame: 2 }, 'dark')).toEqual({
      board: 'D',
      frame: 2,
    })
    expect(boardFor({ ...pair, scheme: 'dark' as const, darkBoard: 'D' }, 'dark')).toEqual({
      board: 'L',
      frame: 0,
    })
  })
})

describe('credentials', () => {
  const ENV = [
    'SEED_ADMIN_EMAIL=ines@kestrel.test',
    "SEED_ADMIN_PASSWORD='s3cret-admin'",
    'SEED_MEMBER_EMAIL = tom@kestrel.test',
    'SEED_MEMBER_PASSWORD="s3cret-member"',
  ].join('\n')

  test('reads one account per role, unquoted', () => {
    expect(parseRoleCredentials(ENV)).toEqual({
      admin: { email: 'ines@kestrel.test', password: 's3cret-admin' },
      member: { email: 'tom@kestrel.test', password: 's3cret-member' },
    })
  })

  test('the admin falls back to the bootstrap AUTH_ADMIN_* pair', () => {
    expect(parseRoleCredentials('AUTH_ADMIN_EMAIL=a@x\nAUTH_ADMIN_PASSWORD=p')).toEqual({
      admin: { email: 'a@x', password: 'p' },
    })
  })

  test('a half-written pair is an error, not a missing role', () => {
    expect(() => parseRoleCredentials('SEED_MEMBER_EMAIL=m@x')).toThrow(/set together/)
  })

  test('--email/--password override the admin only, and a missing role names its keys', () => {
    const creds = parseRoleCredentials(ENV)
    expect(credentialFor('admin', creds, { email: 'other@x' })).toEqual({
      email: 'other@x',
      password: 's3cret-admin',
    })
    expect(credentialFor('member', creds, { email: 'other@x' }).email).toBe('tom@kestrel.test')
    expect(() => credentialFor('member', {}, {})).toThrow(/SEED_MEMBER_EMAIL/)
  })
})

describe('parseSelectorConfig', () => {
  test('THE SHIPPED template-selectors.json is exactly the documented pairing', () => {
    const raw = JSON.parse(
      readFileSync(join(import.meta.dir, 'template-selectors.json'), 'utf8')
    ) as unknown
    expect(parseSelectorConfig(raw)).toEqual({
      section: { board: '.f [data-kit]', live: '[data-component-type]' },
      name: { board: 'data-kit', live: 'data-component-type' },
      unstamped: {
        live: '[data-island]:not([data-component-type]), [data-component]:not([data-component-type])',
        names: ['data-component', 'data-island'],
        hooks: {
          'data-component': [
            'alert',
            'code-block',
            'cta',
            'docs-article-header',
            'docs-contribution-footer',
            'docs-last-updated',
            'icon',
            'markdown',
          ],
        },
      },
    })
  })

  test('`unstamped.hooks` is optional, and refused when it names no marker or no value', () => {
    const base = {
      section: { board: 'a', live: 'b' },
      name: { board: 'data-kit', live: 'data-component-type' },
    }
    const unstamped = { live: '[x]', names: ['data-component'] }
    expect(parseSelectorConfig({ ...base, unstamped }).unstamped?.hooks).toBeUndefined()
    expect(
      parseSelectorConfig({
        ...base,
        unstamped: { ...unstamped, hooks: { 'data-component': ['markdown'] } },
      }).unstamped?.hooks
    ).toEqual({ 'data-component': ['markdown'] })
    expect(() =>
      parseSelectorConfig({ ...base, unstamped: { ...unstamped, hooks: { 'data-island': ['x'] } } })
    ).toThrow(/not one of `names`/)
    expect(() =>
      parseSelectorConfig({ ...base, unstamped: { ...unstamped, hooks: { 'data-component': [] } } })
    ).toThrow(/distinct values/)
    expect(() =>
      parseSelectorConfig({
        ...base,
        unstamped: { ...unstamped, hooks: { 'data-component': ['a', 'a'] } },
      })
    ).toThrow(/distinct values/)
    expect(() => parseSelectorConfig({ ...base, unstamped: { ...unstamped, hooks: {} } })).toThrow(
      /is empty/
    )
  })

  test('`unstamped` is optional, and refused when half-written', () => {
    const base = {
      section: { board: 'a', live: 'b' },
      name: { board: 'data-kit', live: 'data-component-type' },
    }
    expect(parseSelectorConfig(base).unstamped).toBeUndefined()
    expect(() => parseSelectorConfig({ ...base, unstamped: { names: ['x'] } })).toThrow(
      /unstamped.live/
    )
    expect(() =>
      parseSelectorConfig({ ...base, unstamped: { live: '[x]', names: ['[x]'] } })
    ).toThrow(/attribute NAMES/)
    expect(() => parseSelectorConfig({ ...base, unstamped: { live: '[x]', names: [] } })).toThrow(
      /attribute NAMES/
    )
  })

  test('refuses a half-written config, and a selector where a name belongs', () => {
    expect(() => parseSelectorConfig({ section: { board: 'a' } })).toThrow(/section.live/)
    expect(() =>
      parseSelectorConfig({
        section: { board: 'a', live: 'b' },
        name: { board: '[data-kit]', live: 'x' },
      })
    ).toThrow(/attribute NAME/)
  })
})

/** One side of one pair, as `structure-template.ts` hands it to the join. */
const side = (
  s: 'console' | 'board',
  comps: readonly (readonly [string, number, number])[]
): SideStructure => ({
  slug: 'deals-a',
  side: s,
  totalHeight: 900,
  sections: comps.map(([title, height, drawings], i) => ({
    id: null,
    title,
    top: i * 100,
    height,
    drawings,
  })),
})

describe('the G3 join, fed template-shaped sides', () => {
  test('pairs components by (name, rank) and reports a nested-count drift', () => {
    const diff = diffSides(
      side('console', [
        ['sidebar', 900, 6],
        ['kpi', 80, 0],
        ['kpi', 80, 0],
        ['kanban', 600, 8],
      ]),
      side('board', [
        ['sidebar', 900, 6],
        ['kpi', 80, 0],
        ['kpi', 80, 0],
        ['kanban', 600, 9],
      ]),
      'deals-a'
    )
    expect(diff.structural).toBe(1)
    expect(diff.rows.find((r) => r.section === 'kanban')).toMatchObject({
      consoleDrawings: 8,
      boardDrawings: 9,
      delta: 0,
    })
  })

  test('a component only one side has is a row with a null half', () => {
    const diff = diffSides(
      side('console', [['kpi', 80, 0]]),
      side('board', [
        ['kpi', 80, 0],
        ['filter-bar', 40, 0],
      ]),
      'deals-a'
    )
    expect(diff.structural).toBe(1)
    expect(diff.rows.find((r) => r.section === 'filter-bar')?.consoleHeight).toBeNull()
  })
})

/** A node with only what the descent reads. */
const node = (
  name: string,
  children: readonly ComponentNode[] = [],
  over: Partial<ComponentNode> = {}
): ComponentNode => ({ name, stamped: true, top: 0, height: 10, drawings: 0, children, ...over })

describe('LAYOUT_WRAPPER_TYPES', () => {
  test('is the layout category minus the two drawn surfaces', () => {
    expect([...LAYOUT_WRAPPER_TYPES].sort()).toEqual([
      'aspect-ratio',
      'container',
      'flex',
      'grid',
      'message-scroller',
      'resizable',
    ])
    for (const drawn of DRAWN_LAYOUT_TYPES) expect(LAYOUT_WRAPPER_TYPES.has(drawn)).toBe(false)
  })
})

describe('contentNodesOf', () => {
  test('descends a wrapper chain to the components inside, in document order', () => {
    const tree = [
      node('container', [
        node('sidebar', [node('link'), node('link')]),
        node('container', [node('grid', [node('kpi'), node('kpi')]), node('kanban')]),
      ]),
    ]
    expect(contentNodesOf(tree).map((n) => n.name)).toEqual(['sidebar', 'kpi', 'kpi', 'kanban'])
  })

  test('keeps a drawn surface whole, and a wrapper with nothing inside it', () => {
    const tree = [node('card', [node('kpi')]), node('container'), node('sidebar', [node('link')])]
    expect(contentNodesOf(tree).map((n) => n.name)).toEqual(['card', 'container', 'sidebar'])
  })

  test('never descends an unstamped node, whatever it is called', () => {
    const tree = [node('container', [node('list', [node('text')], { stamped: false })])]
    const content = contentNodesOf(tree)
    expect(content.map((n) => [n.name, n.stamped])).toEqual([['list', false]])
  })

  test('takes the wrapper set as a parameter', () => {
    const tree = [node('card', [node('kpi')])]
    expect(contentNodesOf(tree, new Set(['card'])).map((n) => n.name)).toEqual(['kpi'])
  })
})

describe('stampedNamesOf', () => {
  test('is every STAMPED name at any depth', () => {
    const tree = [
      node('card', [node('button')]),
      node('code'),
      node('list', [], { stamped: false }),
    ]
    expect([...stampedNamesOf(tree)].sort()).toEqual(['button', 'card', 'code'])
  })
})

const names = (nodes: readonly ComponentNode[]): readonly string[] => nodes.map((n) => n.name)

describe('drawnOnlyNodesOf', () => {
  const drawn = new Set(['card', 'button', 'code', 'table'])

  test('keeps the drawn types, drops the rest, and counts what it excluded', () => {
    const tree = [node('icon'), node('text'), node('code'), node('text'), node('link')]
    const result = drawnOnlyNodesOf(tree, drawn, canonicalLiveType)
    expect(names(result.nodes)).toEqual(['code'])
    expect(result.unfiltered).toBe(5)
    expect(result.excluded).toEqual({ icon: 1, text: 2, link: 1 })
  })

  test('descends a non-drawn node so a drawn one inside it surfaces in its place', () => {
    const tree = [node('text', [node('button')]), node('link', [node('icon')])]
    const result = drawnOnlyNodesOf(tree, drawn, canonicalLiveType)
    expect(names(result.nodes)).toEqual(['button'])
    expect(result.excluded).toEqual({ text: 1, link: 1, icon: 1 })
  })

  test('recounts a kept node over its DRAWN descendants only', () => {
    const tree = [
      node('card', [node('text'), node('button', [node('icon')]), node('link')], { drawings: 4 }),
    ]
    const [card] = drawnOnlyNodesOf(tree, drawn, canonicalLiveType).nodes
    expect(card?.drawings).toBe(1)
  })

  test('judges a live stamp in BOARD vocabulary — a data-table is a drawn table', () => {
    const result = drawnOnlyNodesOf([node('data-table'), node('text')], drawn, canonicalLiveType)
    expect(names(result.nodes)).toEqual(['data-table'])
    expect(result.excluded).toEqual({ text: 1 })
  })

  test('always keeps an unstamped node — its name is a marker, not a type', () => {
    const tree = [node('record-drawer', [node('text')], { stamped: false })]
    const result = drawnOnlyNodesOf(tree, drawn, canonicalLiveType)
    expect(result.nodes.map((n) => [n.name, n.stamped])).toEqual([['record-drawer', false]])
    expect(result.excluded).toEqual({})
  })

  test('descends the layout wrappers first, exactly as the unfiltered report does', () => {
    const tree = [node('container', [node('text'), node('grid', [node('card'), node('card')])])]
    const result = drawnOnlyNodesOf(tree, drawn, canonicalLiveType)
    expect(names(result.nodes)).toEqual(['card', 'card'])
    expect(result.unfiltered).toBe(contentNodesOf(tree).length)
    expect(result.excluded).toEqual({ text: 1 })
  })

  test('an empty drawn set keeps nothing stamped', () => {
    const result = drawnOnlyNodesOf([node('text'), node('code')], new Set(), canonicalLiveType)
    expect(result.nodes).toEqual([])
    expect(result.unfiltered).toBe(2)
  })
})

describe('expectStatus — a designed not-found page paired at its natural address', () => {
  test('absent = the default 2xx contract, and nothing is recorded', () => {
    expect(parsePairEntry('home', PAIR).expectStatus).toBeUndefined()
  })

  test('`expectStatus: 404` is carried through the parser AND onto the live target', () => {
    const pair = { ...PAIR, route: '/no-such-page', frame: 2, expectStatus: 404 }
    expect(parsePairEntry('not-found', pair).expectStatus).toBe(404)
    const [live] = targetsFromPairMap({ pairs: { 'not-found': pair } }, 'live')
    expect(live?.expectStatus).toBe(404)
  })

  test('the BOARD target never carries it: a board file always answers 200', () => {
    const pair = { ...PAIR, expectStatus: 404 }
    const [board] = targetsFromPairMap({ pairs: { 'not-found': pair } }, 'board')
    expect(board?.expectStatus).toBeUndefined()
  })

  test('refuses what a navigation can never settle on, and non-integers', () => {
    for (const bad of [301, 302, 100, 199, 600, 404.5, '404', null])
      expect(() => parseExpectStatus('x', bad)).toThrow(/expectStatus/)
    for (const good of [200, 204, 404, 410, 500]) expect(parseExpectStatus('x', good)).toBe(good)
  })
})

/** A synthetic node as `readComponents` measures it. */
const measured = (
  name: string,
  box: { top: number; height: number; width: number },
  extra: Partial<MeasuredNode> = {}
): MeasuredNode => ({ name, stamped: true, drawings: 0, children: [], ...box, ...extra })

describe('resolveControlledGeometry — a hidden host reads its aria-controls panel', () => {
  const panel = { top: 0, height: 900, width: 480 }

  test('a zero-box host with a visible controlled panel takes the panel geometry', () => {
    // A `display: none` host with a fixed portaled panel.
    const [drawer] = resolveControlledGeometry([
      measured('record-drawer', { top: 312, height: 0, width: 0 }, { controlled: panel }),
    ])
    expect(drawer).toEqual({
      name: 'record-drawer',
      stamped: true,
      drawings: 0,
      children: [],
      top: 0,
      height: 900,
      via: 'aria-controls',
    })
  })

  test('a VISIBLE element keeps its own box even when it names a panel', () => {
    // A toggle button names its menu; its box is still the button.
    const [button] = resolveControlledGeometry([
      measured('button', { top: 40, height: 32, width: 90 }, { controlled: panel }),
    ])
    expect(button).toMatchObject({ top: 40, height: 32 })
    expect(button?.via).toBeUndefined()
  })

  test('a zero-box host whose target is missing or has no area keeps its zero box', () => {
    const [missing, empty] = resolveControlledGeometry([
      measured('record-drawer', { top: 312, height: 0, width: 0 }),
      measured(
        'record-drawer',
        { top: 312, height: 0, width: 0 },
        {
          controlled: { top: 0, height: 0, width: 480 },
        }
      ),
    ])
    expect(missing).toMatchObject({ top: 312, height: 0 })
    expect(missing?.via).toBeUndefined()
    expect(empty?.via).toBeUndefined()
  })

  test('a zero-WIDTH node counts as no box too, and the rule applies at every depth', () => {
    const [shell] = resolveControlledGeometry([
      measured(
        'container',
        { top: 0, height: 900, width: 1280 },
        {
          children: [
            measured('record-drawer', { top: 10, height: 20, width: 0 }, { controlled: panel }),
          ],
        }
      ),
    ])
    expect(shell?.via).toBeUndefined()
    expect(shell?.children[0]).toMatchObject({ height: 900, via: 'aria-controls' })
  })

  test('the raw measurement fields never leak into the tree the join reads', () => {
    const [plain] = resolveControlledGeometry([measured('card', { top: 1, height: 2, width: 3 })])
    expect(Object.keys(plain ?? {}).sort()).toEqual(
      ['children', 'drawings', 'height', 'name', 'stamped', 'top'].sort()
    )
  })
})

/** A form stamped inside a portaled panel, as `readComponents` reads it. */
const form = (extra: Partial<MeasuredNode> = {}): MeasuredNode =>
  measured('form', { top: 180, height: 400, width: 440 }, { drawings: 3, ...extra })

describe('resolveControlledGeometry — a redirecting host adopts what was portaled out of it', () => {
  const panel = { top: 120, height: 560, width: 480, id: 'base-ui-r1' }

  test('a top-level node inside the host panel becomes the host child, and its drawings join', () => {
    // The dialog shape: `display: none` host, form stamped inside the portaled popup.
    const [dialog, ...rest] = resolveControlledGeometry([
      measured('dialog', { top: 0, height: 0, width: 0 }, { controlled: panel }),
      form({ portaledIn: 'base-ui-r1' }),
    ])
    expect(rest).toEqual([])
    expect(dialog).toMatchObject({ top: 120, height: 560, via: 'aria-controls', drawings: 4 })
    expect(dialog?.children).toEqual([
      { name: 'form', stamped: true, top: 180, height: 400, drawings: 3, children: [] },
    ])
  })

  test('a host nested at any depth adopts too', () => {
    const [shell] = resolveControlledGeometry([
      measured(
        'container',
        { top: 0, height: 900, width: 1280 },
        { children: [measured('dialog', { top: 0, height: 0, width: 0 }, { controlled: panel })] }
      ),
      form({ portaledIn: 'base-ui-r1' }),
    ])
    expect(shell?.children[0]?.children.map((c) => c.name)).toEqual(['form'])
    // The ancestor counts the adopted form too: its own synthetic 0, plus the form and
    // the 3 stamped components inside it.
    expect(shell?.drawings).toBe(4)
  })

  test('no redirect, no adoption: the portaled node stays top-level', () => {
    // A host WITHOUT aria-controls — today's dialog — cannot claim its form.
    const nodes = resolveControlledGeometry([
      measured('dialog', { top: 0, height: 0, width: 0 }),
      form({ portaledIn: 'base-ui-r1' }),
    ])
    expect(nodes.map((n) => n.name)).toEqual(['dialog', 'form'])
    expect(nodes[0]?.height).toBe(0)
  })

  test('a node naming a panel no host redirects to is left where it is', () => {
    const nodes = resolveControlledGeometry([
      measured('dialog', { top: 0, height: 0, width: 0 }, { controlled: panel }),
      form({ portaledIn: 'someone-else' }),
    ])
    expect(nodes.map((n) => n.name)).toEqual(['dialog', 'form'])
    expect(nodes.some((n) => 'portaledIn' in n)).toBe(false)
  })
})

describe('resolveControlledGeometry — marks a node with no rendered box', () => {
  test('zero height with a width (the closed sidebar-drawer marker) is unrendered', () => {
    const [marker] = resolveControlledGeometry([
      measured('drawer', { top: 0, height: 0, width: 390 }),
    ])
    expect(marker?.unrendered).toBe(true)
  })

  test('zero width with a height is unrendered; so is a display:none 0 x 0 box', () => {
    const [thin, gone] = resolveControlledGeometry([
      measured('button', { top: 0, height: 28, width: 0 }),
      measured('button', { top: 0, height: 0, width: 0 }),
    ])
    expect(thin?.unrendered).toBe(true)
    expect(gone?.unrendered).toBe(true)
  })

  test('a zero-box host redirected through aria-controls HAS a box, and is not marked', () => {
    const [drawer] = resolveControlledGeometry([
      measured(
        'drawer',
        { top: 312, height: 0, width: 0 },
        { controlled: { top: 0, height: 618, width: 480 } }
      ),
    ])
    expect(drawer).toMatchObject({ height: 618, via: 'aria-controls' })
    expect(drawer?.unrendered).toBeUndefined()
  })

  test('a visible box is never marked', () => {
    const [card] = resolveControlledGeometry([measured('card', { top: 0, height: 1, width: 1 })])
    expect(card?.unrendered).toBeUndefined()
  })
})

/** A ranked reading of `nodes`, as `structure-template.ts` hands it to the join. */
const sideOfNodes = (s: 'console' | 'board', nodes: readonly ComponentNode[]): SideStructure => ({
  slug: 'contacts-drawer',
  side: s,
  totalHeight: 618,
  sections: nodes.map((n) => ({
    id: null,
    title: n.name,
    top: n.top,
    height: n.height,
    drawings: 0,
  })),
})

describe('renderedNodesOf', () => {
  const hidden = { unrendered: true } as const

  test('skips a stamped node with no box, counting it per type', () => {
    const { nodes, unrendered } = renderedNodesOf([
      node('drawer', [], { height: 0, ...hidden }),
      node('sidebar'),
      node('drawer', [], { height: 618 }),
    ])
    expect(names(nodes)).toEqual(['sidebar', 'drawer'])
    expect(nodes[1]?.height).toBe(618)
    expect(unrendered).toEqual({ drawer: 1 })
  })

  test("the E1 shape: the 0 px marker no longer takes the board drawer's rank", () => {
    const live = renderedNodesOf([
      node('drawer', [], { height: 0, ...hidden }),
      node('sidebar', [], { height: 204 }),
      node('table', [], { height: 595 }),
      node('drawer', [], { height: 618, via: 'aria-controls' }),
    ]).nodes
    const board = [
      node('sidebar', [], { height: 204 }),
      node('table', [], { height: 595 }),
      node('drawer', [], { height: 618 }),
    ]
    const diff = diffSides(
      sideOfNodes('console', live),
      sideOfNodes('board', board),
      'contacts-drawer'
    )
    expect(diff.rows.find((r) => r.section.startsWith('drawer'))).toMatchObject({
      consoleHeight: 618,
      boardHeight: 618,
      order: 0,
    })
    expect(diff.structural).toBe(0)
  })

  test('hoists the rendered children of a skipped node into its place', () => {
    const { nodes, unrendered } = renderedNodesOf([
      node('container', [node('button', [], { height: 28 })], { height: 0, ...hidden }),
    ])
    expect(names(nodes)).toEqual(['button'])
    expect(unrendered).toEqual({ container: 1 })
  })

  test("drops a skipped node out of every ancestor's drawings", () => {
    const { nodes, unrendered } = renderedNodesOf([
      node(
        'sidebar',
        [
          node('link'),
          node('container', [node('button', [], { height: 0, ...hidden })], {
            drawings: 1,
            height: 0,
            ...hidden,
          }),
        ],
        { drawings: 3 }
      ),
    ])
    expect(nodes[0]?.drawings).toBe(1)
    expect(names(nodes[0]?.children ?? [])).toEqual(['link'])
    expect(unrendered).toEqual({ container: 1, button: 1 })
  })

  test('keeps an UNSTAMPED node with no box — a missing stamp is a defect to show', () => {
    const { nodes, unrendered } = renderedNodesOf([
      node('sidebar-drawer', [], { stamped: false, height: 0, ...hidden }),
    ])
    expect(names(nodes)).toEqual(['sidebar-drawer'])
    expect(unrendered).toEqual({})
  })

  test('a tree with nothing to skip comes back as it went in, with an empty census', () => {
    const tree = [node('card', [node('button')], { drawings: 1 })]
    expect(renderedNodesOf(tree)).toEqual({ nodes: tree, unrendered: {} })
  })

  test('runs before drawn-only: an unrendered drawn type is not compared', () => {
    const { nodes } = renderedNodesOf([
      node('button', [], { height: 0, ...hidden }),
      node('button', [], { height: 28 }),
    ])
    const filtered = drawnOnlyNodesOf(nodes, new Set(['button']), (t) => t)
    expect(filtered.nodes.map((n) => n.height)).toEqual([28])
    expect(filtered.unfiltered).toBe(1)
  })
})

describe('formatUnrenderedStampsLine', () => {
  test('lists each side, largest count first, `none` for an empty census', () => {
    expect(formatUnrenderedStampsLine({ console: { drawer: 1, button: 2 }, board: {} })).toContain(
      'skipped live button 2, drawer 1; board none'
    )
  })

  test('a side that was not read prints an em dash', () => {
    expect(formatUnrenderedStampsLine({ console: null, board: {} })).toContain(
      'skipped live —; board none'
    )
  })
})

describe('rect masks', () => {
  test('read a box in CSS px, and a selector as no box', () => {
    expect(parseRectMask('rect:273,200,1150,540')).toEqual({
      x: 273,
      y: 200,
      width: 1150,
      height: 540,
    })
    expect(parseRectMask('[data-proposed]')).toBeUndefined()
  })

  test('refuse a malformed box rather than masking nothing', () => {
    expect(() => parseRectMask('rect:1,2,3')).toThrow(/rect:<x>/)
    expect(() => normalizeMaskList(['rect:a,b,c,d'])).toThrow(/rect:<x>/)
    expect(normalizeMaskList(['rect:0,0,10,10', '.x'])).toEqual(['rect:0,0,10,10', '.x'])
  })
})
