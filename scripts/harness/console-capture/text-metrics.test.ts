/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for G3-text — the pure half: gathering a kit's runs out of its
 * component tree, pairing board runs with live runs, deciding what differs, and
 * the join that puts `textDiffs` on a page. The fixtures are component TREES as
 * `readComponents` returns them (the browser half needs a live page).
 */

import { describe, expect, test } from 'bun:test'
import { diffSides, type SideStructure } from './structure-report'
import { toReading } from './structure-template'
import {
  allTextsOf,
  clipText,
  diffTextRuns,
  differingFields,
  formatTextBlock,
  formatTextDiff,
  pairTextRuns,
  sameColor,
  TEXT_LINES_SHOWN,
  type TextRun,
} from './text-metrics'
import type { ComponentNode } from './template-mode'

let seq = 0
const run = (text: string, over: Partial<Omit<TextRun, 'text'>> = {}): TextRun => ({
  seq: seq++,
  text,
  fontSize: 14,
  fontWeight: 400,
  color: '#1c1716',
  lineHeight: 21,
  textTransform: 'none',
  height: 18,
  lines: 1,
  ...over,
})

const node = (
  name: string,
  texts: readonly TextRun[],
  children: readonly ComponentNode[] = []
): ComponentNode => ({
  name,
  stamped: true,
  top: 0,
  height: 82,
  drawings: children.length,
  children,
  texts,
})

describe('allTextsOf — a kit is its own runs plus its children', () => {
  test('merges nested runs back into document order', () => {
    const title = run('Pipeline')
    const figure = run('€701 500')
    const caption = run('this quarter')
    const tree = node('card', [title, caption], [node('kpi', [figure])])
    expect(allTextsOf(tree).map((r) => r.text)).toEqual(['Pipeline', '€701 500', 'this quarter'])
  })

  test('a node read without texts contributes nothing', () => {
    expect(allTextsOf({ children: [] })).toEqual([])
  })
})

describe('pairTextRuns', () => {
  test('equal copy pairs one to one', () => {
    const board = [run('Open'), run('Won')]
    const live = [run('Open'), run('Won')]
    expect(pairTextRuns(board, live).map((p) => p.live?.text)).toEqual(['Open', 'Won'])
  })

  test('a run added live does not shift the runs after it', () => {
    const board = [run('Open pipeline'), run('€701 500')]
    const live = [run('Open pipeline'), run('sr-only hint'), run('€701 500')]
    expect(pairTextRuns(board, live).map((p) => p.live?.text)).toEqual([
      'Open pipeline',
      '€701 500',
    ])
  })

  test('different copy between two anchors still meets its counterpart', () => {
    const board = [run('Coming today'), run('38'), run('Registered')]
    const live = [run('Coming today'), run('83'), run('Registered')]
    expect(pairTextRuns(board, live).map((p) => p.live?.text)).toEqual([
      'Coming today',
      '83',
      'Registered',
    ])
  })

  test('a board run with nothing live to meet is unpaired', () => {
    const board = [run('Title'), run('Only on the board')]
    const live = [run('Title')]
    const pairs = pairTextRuns(board, live)
    expect(pairs[1]?.live).toBeUndefined()
    expect(pairs.map((p) => p.index)).toEqual([0, 1])
  })

  test('live runs left over are dropped — drawn-only', () => {
    const pairs = pairTextRuns([run('A')], [run('A'), run('B'), run('C')])
    expect(pairs).toHaveLength(1)
  })
})

describe('differingFields', () => {
  test('the KPI of the 2026-10-01 run: 22 px medium drawn, 30 px semibold live', () => {
    const board = run('€701 500', { fontSize: 22, fontWeight: 500, height: 29 })
    const live = run('€701 500', { fontSize: 30, fontWeight: 600, height: 40 })
    expect(differingFields(board, live)).toEqual(['fontSize', 'fontWeight', 'height'])
  })

  test('how a value is WRITTEN is not a difference', () => {
    const board = run('x', { fontSize: 14, color: '#1c1716', height: 18 })
    const live = run('x', { fontSize: 14.2, color: '#1d1716', height: 19 })
    expect(differingFields(board, live)).toEqual([])
  })

  test('line-height counts only when the run wraps', () => {
    const one = differingFields(run('x', { lineHeight: 20.25 }), run('x', { lineHeight: 21.21 }))
    expect(one).toEqual([])
    const wrapped = differingFields(
      run('x', { lineHeight: 20.25, lines: 2 }),
      run('x', { lineHeight: 24, lines: 2 })
    )
    expect(wrapped).toEqual(['lineHeight'])
    expect(
      differingFields(run('x', { lineHeight: 'normal', lines: 2 }), run('x', { lines: 2 }))
    ).toEqual(['lineHeight'])
  })

  test('a muted colour and an uppercase header are differences', () => {
    const board = run('Qualified', { color: '#1c1716' })
    const live = run('Qualified', { color: '#6d6461', textTransform: 'uppercase' })
    expect(differingFields(board, live)).toEqual(['color', 'textTransform'])
  })
})

describe('sameColor', () => {
  test('one byte per channel of rounding; alpha is a channel', () => {
    expect(sameColor('#102030', '#112132')).toBe(true)
    expect(sameColor('#102030', '#102034')).toBe(false)
    expect(sameColor('#102030', '#10203080')).toBe(false)
  })
  test('an unparseable value compares as a string', () => {
    expect(sameColor('transparent', 'transparent')).toBe(true)
  })
})

describe('diffTextRuns', () => {
  test('records kit, rank, run index, clipped copy and both sides', () => {
    const board = [run('Open pipeline'), run('€701 500', { fontSize: 22 })]
    const live = [run('Open pipeline'), run('€701 500', { fontSize: 30 })]
    const [diff, ...rest] = diffTextRuns('kpi', 2, board, live)
    expect(rest).toEqual([])
    expect(diff).toMatchObject({
      kit: 'kpi',
      rank: 2,
      run: 1,
      text: '€701 500',
      fields: ['fontSize'],
    })
    expect(diff?.board.fontSize).toBe(22)
    expect(diff?.live?.fontSize).toBe(30)
    expect(diff?.liveText).toBeUndefined()
  })

  test('a missing board run is a diff with live null; other copy rides as liveText', () => {
    const board = [run('Title'), run('38', { fontSize: 22 }), run('Only drawn')]
    const live = [run('Title'), run('83', { fontSize: 30 })]
    const diffs = diffTextRuns('kpi', 0, board, live)
    expect(diffs.map((d) => [d.run, d.fields, d.liveText ?? null])).toEqual([
      [1, ['fontSize'], '83'],
      [2, ['missing'], null],
    ])
    expect(diffs[1]?.live).toBeNull()
  })

  test('the copy is clipped to 40 characters', () => {
    expect(clipText('x'.repeat(50))).toHaveLength(40)
  })
})

describe('formatting', () => {
  test('one line per diff', () => {
    const [diff] = diffTextRuns(
      'kpi (other)',
      0,
      [run('38', { fontSize: 22, fontWeight: 500 })],
      [run('38', { fontSize: 30, fontWeight: 600 })]
    )
    expect(formatTextDiff(diff!)).toBe(
      '  kpi (other)#0 run 0 "38" fontSize 22px→30px, fontWeight 500→600'
    )
  })

  test('the block states the verdict and caps what it prints', () => {
    expect(formatTextBlock([], 12)).toMatch(/^G3-text\s+0 of 12 board run\(s\) differ$/)
    const many = Array.from({ length: TEXT_LINES_SHOWN + 3 }, (_, i) =>
      diffTextRuns('text', i, [run('a', { fontSize: 10 })], [run('a', { fontSize: 20 })])
    ).flat()
    const block = formatTextBlock(many, 40).split('\n')
    expect(block[0]).toContain(
      `${String(many.length)} of 40 board run(s) differ in ${String(many.length)} kit(s)`
    )
    expect(block).toHaveLength(TEXT_LINES_SHOWN + 2)
    expect(block.at(-1)).toContain('3 more in structure.json')
  })
})

const side = (who: 'console' | 'board', figure: TextRun): SideStructure => ({
  slug: 'deals-a',
  side: who,
  totalHeight: 788,
  sections: [
    { id: null, title: 'kpi', top: 100, height: 82, drawings: 0, texts: [run('Open'), figure] },
    { id: null, title: 'kpi', top: 100, height: 82, drawings: 0, texts: [run('Won'), run('3')] },
  ],
})

const plain = (who: 'console' | 'board'): SideStructure => ({
  slug: 'p',
  side: who,
  totalHeight: 10,
  sections: [{ id: null, title: 'A', top: 0, height: 10, drawings: 0 }],
})

describe('the join — G3-text rides beside G3, never in it', () => {
  test('a structurally clean page can carry text diffs, ranked per kit', () => {
    const page = diffSides(
      side('console', run('€701 500', { fontSize: 30 })),
      side('board', run('€701 500', { fontSize: 22 })),
      'deals-a'
    )
    expect(page.structural).toBe(0)
    expect(page.textRuns).toBe(4)
    expect(page.textDiffs?.map((d) => [d.kit, d.rank, d.run])).toEqual([['kpi (other)', 0, 1]])
  })

  test('a console page (no texts anywhere) gets no G3-text fields at all', () => {
    const page = diffSides(plain('console'), plain('board'), 'p')
    expect('textDiffs' in page).toBe(false)
    expect('textRuns' in page).toBe(false)
  })

  test('the template reading hands each ranked kit its whole subtree of runs', () => {
    const tree = [node('card', [run('Pipeline')], [node('kpi', [run('€1')])])]
    const reading = toReading('deals-a', 'board', { components: tree, rootHeight: 788 }, undefined)
    expect(reading.sections[0]?.texts.map((r) => r.text)).toEqual(['Pipeline', '€1'])
  })
})
