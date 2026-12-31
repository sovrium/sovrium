/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { targetsFromPairMap } from './capture-targets'
import {
  hoistOverlays,
  isLiveOnly,
  liveOnlyPairsOf,
  overlayKindsOf,
  parseKinds,
  parsePairState,
  withPairClock,
} from './console-pairs'
import { toReading } from './structure-template'
import {
  parsePairMap,
  parseRoleCredentials,
  parseSelectorConfig,
  type ComponentNode,
} from './template-mode'

const PAIR = { board: 'Main.dc.html', frame: 0, route: '/_admin', viewport: [1440, 876] }

describe('live-only pairs', () => {
  const map = {
    pairs: {
      main: { ...PAIR, signIn: 'admin' },
      offline: { ...PAIR, board: 'S3-offline-state.dc.html', 'live-only': true, reason: 'x' },
    },
  }

  test('are listed with their reason and never parsed into a pair', () => {
    expect(isLiveOnly(map.pairs.offline)).toBe(true)
    expect(isLiveOnly(map.pairs.main)).toBe(false)
    expect(liveOnlyPairsOf(map)).toEqual([
      { slug: 'offline', board: 'S3-offline-state.dc.html', reason: 'x' },
    ])
    expect(parsePairMap(map).pairs.map((p) => p.slug)).toEqual(['main'])
  })

  test('need a reason', () => {
    expect(() => liveOnlyPairsOf({ pairs: { a: { 'live-only': true } } })).toThrow(/reason/)
  })
})

describe('parsePairState', () => {
  test('decodes the walk in the scenario vocabulary and the language', () => {
    expect(
      parsePairState('s1', {
        state: [{ use: 'openPalette' }, { fill: { target: { css: 'input' }, value: 'DV' } }],
        language: 'fr',
      })
    ).toEqual({
      state: [
        { kind: 'use', macro: 'openPalette' },
        { kind: 'fill', target: { css: 'input' }, value: 'DV' },
      ],
      language: 'fr',
    })
    expect(parsePairState('a', {})).toEqual({})
  })

  test('refuses a typo, a shot, and a language that is not a code', () => {
    expect(() => parsePairState('a', { state: [{ clik: { css: 'x' } }] })).toThrow(/unknown step/)
    expect(() => parsePairState('a', { state: [{ shot: { state: 'x' } }] })).toThrow()
    expect(() => parsePairState('a', { language: 'french' })).toThrow(/two-letter/)
    expect(() => parsePairState('a', { state: 'x' })).toThrow(/list/)
  })

  test('rides from the map onto the live target only', () => {
    const raw = { pairs: { s1: { ...PAIR, signIn: 'viewer', state: [{ use: 'openPalette' }] } } }
    expect(parsePairMap(raw).pairs[0]?.signIn).toBe('viewer')
    const map = raw
    const [live] = targetsFromPairMap(map, 'live')
    const [board] = targetsFromPairMap(map, 'board')
    expect(live?.console?.state).toEqual([{ kind: 'use', macro: 'openPalette' }])
    expect(live?.signInRole).toBe('viewer')
    expect(board?.console).toBeUndefined()
  })
})

describe('the viewer credentials', () => {
  test('are read from SEED_VIEWER_*', () => {
    expect(
      parseRoleCredentials('SEED_VIEWER_EMAIL=s@x.example\nSEED_VIEWER_PASSWORD=pw\n').viewer
    ).toEqual({ email: 's@x.example', password: 'pw' })
  })
})

describe('parseKinds', () => {
  test('reads kinds in order and rides on the selector config', () => {
    const raw = {
      section: { board: '[data-parity-kind]', live: '[data-parity-kind]' },
      name: { board: 'data-parity-kind', live: 'data-parity-kind' },
      kinds: { nav: { board: '.sb', live: 'aside' }, kpi: { board: '.kpi', live: '.k' } },
    }
    expect(Object.keys(parseSelectorConfig(raw).kinds ?? {})).toEqual(['nav', 'kpi'])
    expect(parseKinds({})).toEqual({})
  })

  test('refuses an empty block, a non-kebab name and a missing side', () => {
    expect(() => parseKinds({ kinds: {} })).toThrow(/non-empty/)
    expect(() => parseKinds({ kinds: { Nav: { board: 'a', live: 'b' } } })).toThrow(/kebab/)
    expect(() => parseKinds({ kinds: { nav: { board: 'a' } } })).toThrow(/live/)
  })

  test('the committed console config parses', async () => {
    const raw: unknown = await Bun.file(
      'scripts/harness/console-capture/console-selectors.json'
    ).json()
    expect(Object.keys(parseSelectorConfig(raw).kinds ?? {}).length).toBeGreaterThan(0)
  })

  test('reads `overlay: true`, and refuses any other value', () => {
    const { kinds } = parseKinds({
      kinds: { nav: { board: 'a', live: 'b' }, dialog: { board: 'c', live: 'd', overlay: true } },
    })
    expect(kinds?.['dialog']?.overlay).toBe(true)
    expect(kinds?.['nav']).toEqual({ board: 'a', live: 'b' })
    expect([...overlayKindsOf(kinds)]).toEqual(['dialog'])
    expect(overlayKindsOf(undefined).size).toBe(0)
    expect(() => parseKinds({ kinds: { dialog: { board: 'c', live: 'd', overlay: 1 } } })).toThrow(
      /overlay/
    )
  })
})

const committedKinds = async (): Promise<
  NonNullable<ReturnType<typeof parseSelectorConfig>['kinds']>
> => {
  const raw: unknown = await Bun.file(
    'scripts/harness/console-capture/console-selectors.json'
  ).json()
  return parseSelectorConfig(raw).kinds ?? {}
}

describe('a backdrop', () => {
  const kinds = { dialog: { board: '.dialog', live: '[role=dialog]', overlay: true } }

  test('is read per side and rides on the selector config', () => {
    const backdrop = { board: '.overlay', live: '[data-slot=dialog-overlay]' }
    expect(parseKinds({ kinds, backdrop }).backdrop).toEqual(backdrop)
    expect(parseKinds({ kinds }).backdrop).toBeUndefined()
  })

  test('is refused half-written, without kinds, or with no overlay kind to sit under', () => {
    expect(() => parseKinds({ kinds, backdrop: { board: '.overlay' } })).toThrow(/backdrop/)
    expect(() => parseKinds({ backdrop: { board: 'a', live: 'b' } })).toThrow(/needs `kinds`/)
    expect(() =>
      parseKinds({ kinds: { nav: { board: 'a', live: 'b' } }, backdrop: { board: 'a', live: 'b' } })
    ).toThrow(/overlay/)
  })
})

describe('the committed console selectors', () => {
  test('name the scrim of every modal the console opens, and the boards draw', async () => {
    const raw = (await Bun.file(
      'scripts/harness/console-capture/console-selectors.json'
    ).json()) as {
      backdrop?: { board: string; live: string }
    }
    expect(raw.backdrop?.board).toBe('.overlay')
    for (const slot of [
      'sheet-overlay',
      'dialog-overlay',
      'alert-dialog-overlay',
      'drawer-overlay',
    ])
      expect(raw.backdrop?.live).toContain(`[data-slot=${slot}]`)
  })

  test('a dialog and a drawer are overlays, nothing else is', async () => {
    expect([...overlayKindsOf(await committedKinds())].sort()).toEqual(['dialog', 'drawer'])
  })

  test('a dialog is read off its panel, never off a positioner that holds one', async () => {
    const live = (await committedKinds())['dialog']?.live ?? ''
    expect(live).toContain('[data-slot=dialog-content]')
    expect(live).toContain(':not(:has([data-slot=dialog-content]))')
  })

  test("a filter chip's value pill is not a badge", async () => {
    const live = (await committedKinds())['badge']?.live ?? ''
    for (const term of live.split(',').map((t) => t.trim()))
      if (term.startsWith('[data-slot=badge]')) expect(term).toContain(':not([data-filter-chip] *)')
  })
})

const node = (
  name: string,
  height: number,
  children: readonly ComponentNode[] = [],
  text?: string
): ComponentNode => {
  const below = (n: ComponentNode): number => n.children.reduce((sum, c) => sum + 1 + below(c), 0)
  const self: ComponentNode = {
    name,
    stamped: true,
    top: 0,
    height,
    drawings: 0,
    children,
    ...(text === undefined
      ? {}
      : {
          texts: [
            {
              seq: 0,
              text,
              fontSize: 12,
              fontWeight: 400,
              color: '#000000',
              lineHeight: 'normal',
              textTransform: 'none',
              height: 16,
              lines: 1,
            },
          ],
        }),
  }
  return { ...self, drawings: below(self) }
}

describe('hoistOverlays', () => {
  const OVERLAYS = new Set(['dialog', 'drawer'])

  test('lifts a dialog mounted inside the toolbar to the top level, after the page', () => {
    // The r2 shape: the CSV import dialog is mounted inside the grid toolbar.
    const dialog = node('dialog', 613, [node('button', 32)], 'Import CSV')
    const toolbar = node('toolbar', 32, [node('button', 32), dialog], 'Add filter')
    const tree = [node('nav', 876), node('header', 48), toolbar, node('records-grid', 756)]
    const out = hoistOverlays(tree, OVERLAYS)
    expect(out.map((n) => n.name)).toEqual(['nav', 'header', 'toolbar', 'records-grid', 'dialog'])
    const lifted = out.find((n) => n.name === 'toolbar')
    expect(lifted?.drawings).toBe(1)
    expect(lifted?.children.map((c) => c.name)).toEqual(['button'])
    expect(out.at(-1)).toBe(dialog)
  })

  test('takes the weight off every ancestor, at any depth', () => {
    const dialog = node('dialog', 400, [node('button', 32), node('button', 32)])
    const tree = [node('records-grid', 700, [node('toolbar', 40, [dialog]), node('pager', 40)])]
    const [grid, lifted] = hoistOverlays(tree, OVERLAYS)
    expect(grid?.drawings).toBe(2) // toolbar + pager; the dialog's three are gone
    expect(grid?.children[0]?.drawings).toBe(0)
    expect(lifted?.name).toBe('dialog')
  })

  test('keeps a top-level overlay in place and an overlay inside an overlay with its host', () => {
    const inner = node('dialog', 200)
    const drawer = node('drawer', 876, [inner])
    const tree = [node('nav', 876), drawer, node('header', 48)]
    expect(hoistOverlays(tree, OVERLAYS)).toEqual(tree)
  })

  test('changes nothing without overlay kinds, or with no overlay nested', () => {
    const tree = [node('toolbar', 32, [node('dialog', 600)])]
    expect(hoistOverlays(tree, new Set())).toBe(tree)
    const flat = [node('nav', 876), node('dialog', 600)]
    expect(hoistOverlays(flat, OVERLAYS)).toEqual(flat)
  })

  test("the dialog's texts leave the toolbar's row with it", () => {
    const dialog = node('dialog', 613, [], 'Import CSV')
    const toolbar = node('toolbar', 32, [dialog], 'Add filter')
    const reading = toReading(
      'r2-records-import',
      'console',
      { components: [toolbar], rootHeight: 876 },
      undefined,
      OVERLAYS
    )
    expect(reading.sections.map((s) => [s.title, s.texts.map((t) => t.text)])).toEqual([
      ['toolbar', ['Add filter']],
      ['dialog', ['Import CSV']],
    ])
    expect(reading.sections[0]?.drawings).toBe(0)
  })
})

const readBoardMap = (): Promise<{ pairs: Record<string, { board: string }> }> =>
  Bun.file('docs/user-stories/as-business-admin/admin/console/parity/board-map.json').json()

describe('the committed console board map', () => {
  // The boards are not in this repository. A run holds the map to the folder it
  // is given (`boardFolderProblems`, parity-console-plan.ts); what the map says
  // on its own is held here.
  test('parses whole: every entry is a measured pair or a live-only one with its reason', async () => {
    const raw = await readBoardMap()
    const measured = parsePairMap(raw).pairs.map((p) => p.slug)
    const live = liveOnlyPairsOf(raw).map((p) => p.slug)
    expect(live.length).toBeGreaterThan(0)
    expect([...measured, ...live].sort()).toEqual(Object.keys(raw.pairs).sort())
  })

  test('names each board on one entry, but for the three-host sidebar', async () => {
    const boards = Object.values((await readBoardMap()).pairs).map((p) => p.board)
    expect(new Set(boards).size).toBe(72)
    expect(boards.filter((board) => !/^[\w-]+\.dc\.html$/.test(board))).toEqual([])
    const shared = boards.filter((board, i) => boards.indexOf(board) !== i)
    expect([...new Set(shared)]).toEqual(['10-sidebar-three-hosts.dc.html'])
  })

  test('measures only the three screens the boards are drawn at', async () => {
    const sizes = parsePairMap(await readBoardMap()).pairs.map(
      ({ viewport }) => `${String(viewport.width)}x${String(viewport.height)}`
    )
    expect([...new Set(sizes)].sort()).toEqual(['1024x876', '1440x876', '390x820'])
  })
})

describe('a pair clock', () => {
  test('is normalised to UTC and refused without an offset', () => {
    expect(parsePairState('a2', { clock: '2026-10-14T12:00:00+02:00' })).toEqual({
      clock: '2026-10-14T10:00:00.000Z',
    })
    expect(() => parsePairState('a2', { clock: '2026-10-14T10:00' })).toThrow(/offset/)
    expect(() => parsePairState('a2', { clock: 14 })).toThrow(/ISO instant/)
  })

  test('replaces the run clock on the live side only', () => {
    const target = { console: { clock: '2026-10-14T10:00:00.000Z' } }
    const run = { clock: '2026-10-15T10:00:00.000Z' }
    expect(withPairClock(run, target).clock).toBe('2026-10-14T10:00:00.000Z')
    expect(withPairClock({ ...run, boards: '/b' }, target).clock).toBe(run.clock)
    expect(withPairClock(run, {})).toBe(run)
  })
})
