/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the pure half of `structure-report.ts` — the JOIN.
 *
 * The DOM half needs a browser and two live surfaces, so it is exercised by
 * running the script. Everything here is the arithmetic that decides a page's
 * verdict, and every claim is about a pair of section lists rather than about a
 * page: the join is where an oracle is wrong QUIETLY, with nothing on
 * the page to say so.
 */

import { describe, expect, test } from 'bun:test'
import { canonicalLiveType } from './stamp-vocabulary'
import {
  DRAWING_SELECTOR,
  SECTION_SELECTOR,
  assertDrawnOnlyUsable,
  diffAll,
  diffSides,
  formatDrawnOnlyLine,
  isTemplateReport,
  formatDiffRow,
  isCleanRow,
  chromeOf,
  formatChromeLine,
  keySections,
  parseArgs,
  repeatedTitlesOf,
  rowLabel,
  sectionKindOf,
  readSides,
  sectionKey,
  type DiffRow,
  type SideStructure,
  type StructureSection,
} from './structure-report'
import { contentNodesOf, type ComponentNode } from './template-mode'

/** A section with only the fields the join reads. */
const section = (
  title: string,
  height: number,
  drawings = 0,
  top = 0,
  id: string | null = null
): StructureSection => ({ id, title, top, height, drawings })

/** One side of one page. */
const side = (
  sideName: 'console' | 'board',
  sections: readonly StructureSection[],
  totalHeight = sections.reduce((n, s) => n + s.height, 0)
): SideStructure => ({ slug: 'button', side: sideName, sections, totalHeight })

/** A clean row, which each test then breaks in exactly one way. */
const cleanRow = (over: Partial<DiffRow> = {}): DiffRow => ({
  section: 'Default',
  consoleHeight: 100,
  boardHeight: 100,
  delta: 0,
  consoleDrawings: 2,
  boardDrawings: 2,
  order: 0,
  ...over,
})

describe('the selectors', () => {
  test('the console selector covers BOTH drawing shapes, neither twice', () => {
    // The composition; the SEMANTICS are asserted against a fixture DOM in
    // `structure-selectors.test.ts`, which is where the counting lives.
    //
    // Two terms because the page authors drawings two ways: `previewCard()`
    // frames an option, a variant or a size, while `statesSection()` builds a
    // States cell with no card at all. One term alone reported `drawings 0/N`
    // on all 46 States sections.
    expect(DRAWING_SELECTOR.console).toBe(
      '[data-design-preview-card], [data-design-specimen][data-design-state]'
    )
    expect(DRAWING_SELECTOR.board).toBe('[data-cell]')
  })

  test('no TERM of it is one that would double or over-match', () => {
    // Asserted per term rather than by substring, because the compound
    // `[data-design-specimen][data-design-state]` legitimately CONTAINS the
    // string `[data-design-specimen]` — a substring check here reads as a ban
    // and is really a tripwire on the fix.
    //
    // Three terms are forbidden standing alone. `[data-design-option]` wraps a
    // preview card from outside and `[data-design-specimen]` sits inside one, so
    // either returns every option drawing twice — review 2 counted both and
    // published a doubled catalogue. `[data-design-state]` alone would also
    // match Foundations' state-vocabulary chips, whose board draws zero
    // `[data-cell]`, manufacturing a divergence instead of finding one.
    const terms = DRAWING_SELECTOR.console.split(',').map((term) => term.trim())
    expect(terms).toEqual([
      '[data-design-preview-card]',
      '[data-design-specimen][data-design-state]',
    ])
    for (const forbidden of [
      '[data-design-option]',
      '[data-design-specimen]',
      '[data-design-state]',
    ])
      expect(terms).not.toContain(forbidden)
  })

  test('the console section selector is attribute-scoped, not bare `section`', () => {
    // A bare `section` on the console side would also catch whatever the shell
    // wraps the page in; `data-design-section` is emitted by the page builders.
    expect(SECTION_SELECTOR.console).toBe('section[data-design-section]')
    expect(SECTION_SELECTOR.board).toBe('section')
  })
})

describe('sectionKindOf', () => {
  test('reads the kind off the id, per side', () => {
    expect(sectionKindOf('console', 'design-system-variant-primary')).toBe('variant')
    expect(sectionKindOf('console', 'design-system-option-file-upload-states')).toBe('option')
    expect(sectionKindOf('console', 'design-system-type-states')).toBe('type')
    expect(sectionKindOf('board', 'v-0')).toBe('variant')
    expect(sectionKindOf('board', 'c-10')).toBe('option')
    expect(sectionKindOf('board', 'states')).toBe('type')
    expect(sectionKindOf('board', 'used-on')).toBe('type')
  })

  test('anything else is `other`, which is every non-type page', () => {
    // Foundations, Brand, Voice, Components and the four component pages have
    // unique titles, so `other` on both sides reproduces the title-only join
    // exactly and changes nothing there.
    expect(sectionKindOf('console', 'viewport-narrow')).toBe('other')
    expect(sectionKindOf('board', 'anything-else')).toBe('other')
    expect(sectionKindOf('console', null)).toBe('other')
  })

  test('a board id that merely CONTAINS a kind prefix is not that kind', () => {
    expect(sectionKindOf('board', 'v-0-extra')).toBe('other')
    expect(sectionKindOf('board', 'covers')).toBe('other')
  })
})

describe('sectionKey / keySections', () => {
  test('keys by kind AND title, since the two sides share no ids', () => {
    // Console anchors read `design-system-type-states`; the board's read
    // `states`. No mapping between the ids exists or should — but the KIND is
    // derivable from both, and it is what a title cannot carry.
    expect(sectionKey('type', 'States', 0)).toBe('type|States#0')
    expect(sectionKey('option', 'States', 0)).not.toBe(sectionKey('type', 'States', 0))
  })

  test('occurrence still counts WITHIN a kind, for a genuine duplicate', () => {
    const keyed = keySections('board', [
      section('Empty', 1, 0, 0, 'c-0'),
      section('Rows', 2, 0, 0, 'c-1'),
      section('Empty', 3, 0, 0, 'c-2'),
    ])
    expect(keyed.map(([key]) => key)).toEqual(['option|Empty#0', 'option|Rows#0', 'option|Empty#1'])
  })

  test('does NOT normalise case — a case difference is a finding', () => {
    expect(sectionKey('type', 'States', 0)).not.toBe(sectionKey('type', 'states', 0))
  })
})

describe('repeatedTitlesOf / rowLabel', () => {
  test('qualifies a title only when it repeats somewhere', () => {
    const repeated = repeatedTitlesOf(
      [section('States', 1, 0, 0, 'design-system-type-states'), section('Accept', 1)],
      [section('States', 1, 0, 0, 'states')]
    )
    expect(rowLabel('States', 'type', repeated)).toBe('States')
    expect(rowLabel('Accept', 'option', repeated)).toBe('Accept')
  })

  test('qualifies by KIND, not by an occurrence number', () => {
    // The number disagrees between the two sides — a join on
    // it would pair them crosswise — while the kind is the same on
    // both, so a REVIEW-3 row reads the same whichever side it came from.
    const repeated = repeatedTitlesOf([
      section('States', 1, 2, 0, 'design-system-option-file-upload-states'),
      section('States', 1, 5, 0, 'design-system-type-states'),
    ])
    expect(rowLabel('States', 'option', repeated)).toBe('States (option)')
    expect(rowLabel('States', 'type', repeated)).toBe('States (type)')
  })
})

describe('diffSides — two sections with the SAME title', () => {
  test('pairs by kind, not by position', () => {
    // Measured on the live corpus. `file-upload` carries a `States` option
    // showcase (2 drawings) and the type's `States` strip (5), and the two
    // sides order them differently: the board draws its strip BEFORE the option
    // showcases, the console AFTER. Joining on title plus document order paired
    // them crosswise — console 2 against board 5 and console 5 against board 2,
    // two fabricated count-mismatch rows on a page whose counts agree.
    const consoleSide: SideStructure = {
      slug: 'file-upload',
      side: 'console',
      totalHeight: 1000,
      sections: [
        section('States', 537, 2, 0, 'design-system-option-file-upload-states'),
        section('States', 214, 5, 0, 'design-system-type-states'),
      ],
    }
    const boardSide: SideStructure = {
      slug: 'file-upload',
      side: 'board',
      totalHeight: 1000,
      sections: [section('States', 214, 5, 0, 'states'), section('States', 537, 2, 0, 'c-2')],
    }
    const diff = diffSides(consoleSide, boardSide, 'file-upload')
    const byLabel = new Map(diff.rows.map((row) => [row.section, row]))
    expect(byLabel.get('States (option)')?.consoleDrawings).toBe(2)
    expect(byLabel.get('States (option)')?.boardDrawings).toBe(2)
    expect(byLabel.get('States (type)')?.consoleDrawings).toBe(5)
    expect(byLabel.get('States (type)')?.boardDrawings).toBe(5)
    // Zero drawing mismatches, and zero height deltas: the counts always agreed.
    expect(diff.rows.filter((row) => row.consoleDrawings !== row.boardDrawings)).toEqual([])
    expect(diff.rows.filter((row) => row.delta !== 0)).toEqual([])
  })

  test('the ORDER difference is still reported, because it is real', () => {
    // The board draws its strip first and the console last. That is a genuine
    // structural difference and the row must keep saying so — the fix removes a
    // fabricated count mismatch, it does not hide a true ordering one.
    const diff = diffSides(
      {
        slug: 'x',
        side: 'console',
        totalHeight: 0,
        sections: [
          section('States', 10, 2, 0, 'design-system-option-x-states'),
          section('States', 10, 5, 0, 'design-system-type-states'),
        ],
      },
      {
        slug: 'x',
        side: 'board',
        totalHeight: 0,
        sections: [section('States', 10, 5, 0, 'states'), section('States', 10, 2, 0, 'c-2')],
      },
      'x'
    )
    expect(diff.rows.find((row) => row.section === 'States (type)')?.order).toBe(1)
    expect(diff.rows.find((row) => row.section === 'States (option)')?.order).toBe(-1)
    expect(diff.structural).toBe(2)
  })

  test('a DIFFERENT multiplicity pairs the common prefix and keeps the remainder', () => {
    // Two option `States` on one side, one on the other. The first pair joins;
    // the second is one-sided and is KEPT, never dropped — a section the
    // console renders and the board does not is the most valuable row there is.
    const diff = diffSides(
      {
        slug: 'x',
        side: 'console',
        totalHeight: 0,
        sections: [
          section('States', 10, 2, 0, 'design-system-option-x-a'),
          section('States', 20, 3, 0, 'design-system-option-x-b'),
        ],
      },
      { slug: 'x', side: 'board', totalHeight: 0, sections: [section('States', 10, 2, 0, 'c-0')] },
      'x'
    )
    expect(diff.rows).toHaveLength(2)
    expect(diff.rows[0]?.boardDrawings).toBe(2)
    expect(diff.rows[1]?.boardHeight).toBeNull()
    expect(diff.structural).toBe(1)
  })
})

describe('isCleanRow', () => {
  test('needs height, drawings AND order to agree', () => {
    expect(isCleanRow(cleanRow())).toBe(true)
    expect(isCleanRow(cleanRow({ delta: 1 }))).toBe(false)
    expect(isCleanRow(cleanRow({ consoleDrawings: 3 }))).toBe(false)
    expect(isCleanRow(cleanRow({ order: 1 }))).toBe(false)
  })

  test('a one-sided row is never clean', () => {
    expect(isCleanRow(cleanRow({ boardHeight: null, delta: null, order: null }))).toBe(false)
  })

  test('order is not decoration', () => {
    // `chart` puts its States strip last where every other type puts it first,
    // and the rail under `On this page` is built from the same array — so a
    // page whose section order drifts has a table of contents that drifts too.
    expect(isCleanRow(cleanRow({ order: -1 }))).toBe(false)
  })
})

describe('diffSides', () => {
  test('two identical pages are structural 0', () => {
    const sections = [section('Default', 100, 1), section('States', 200, 4)]
    const diff = diffSides(side('console', sections), side('board', sections), 'button')
    expect(diff.structural).toBe(0)
    expect(diff.totalHeightDelta).toBe(0)
    expect(diff.rows).toHaveLength(2)
  })

  test('names WHAT differs, which is the whole point of G3', () => {
    // The pixel score can only say "98.28%". This says which section, by how
    // much, and whether a drawing is missing from it.
    const diff = diffSides(
      side('console', [section('Default', 100, 1), section('Empty', 412, 1)]),
      side('board', [section('Default', 100, 1), section('Empty', 100, 2)]),
      'button'
    )
    expect(diff.structural).toBe(1)
    const empty = diff.rows.find((r) => r.section === 'Empty')
    expect(empty?.delta).toBe(312)
    expect(empty?.consoleDrawings).toBe(1)
    expect(empty?.boardDrawings).toBe(2)
  })

  test('a section only the CONSOLE has still gets a row', () => {
    // The most valuable row in the report: a section the console renders and
    // the board does not is a canvas finding. Dropping the unmatched half is
    // how an oracle reports `structural: 0` on two pages that share one section.
    const diff = diffSides(
      side('console', [section('Default', 100), section('Tooltip', 90)]),
      side('board', [section('Default', 100)]),
      'chart'
    )
    expect(diff.structural).toBe(1)
    const tooltip = diff.rows.find((r) => r.section === 'Tooltip')
    expect(tooltip?.boardHeight).toBeNull()
    expect(tooltip?.delta).toBeNull()
  })

  test('a section only the BOARD has is appended, not dropped', () => {
    const diff = diffSides(
      side('console', [section('Default', 100)]),
      side('board', [section('Default', 100), section('Sizes', 80)]),
      'button'
    )
    expect(diff.rows.map((r) => r.section)).toEqual(['Default', 'Sizes'])
    expect(diff.rows[1]?.consoleHeight).toBeNull()
    expect(diff.structural).toBe(1)
  })

  test('reports ORDER as the index delta, so a moved section is visible', () => {
    const diff = diffSides(
      side('console', [section('States', 10), section('Type', 10)]),
      side('board', [section('Type', 10), section('States', 10)]),
      'chart'
    )
    expect(diff.rows.find((r) => r.section === 'States')?.order).toBe(-1)
    expect(diff.rows.find((r) => r.section === 'Type')?.order).toBe(1)
    expect(diff.structural).toBe(2)
  })

  test('an absent side is every row one-sided, never a silent pass', () => {
    const diff = diffSides(side('console', [section('Default', 100)]), undefined, 'button')
    expect(diff.structural).toBe(1)
    expect(diff.boardTotalHeight).toBeNull()
    expect(diff.totalHeightDelta).toBeNull()
  })

  test('both sides absent is an empty page, and empty is clean', () => {
    // Nothing compared is nothing different — the same rule `ssim` follows for
    // two empty rasters. A page with no sections on either side is reported by
    // the corpus census, not by a fabricated failure here.
    expect(diffSides(undefined, undefined, 'x').structural).toBe(0)
  })

  test('carries both total heights, so the report can be read against capture.json', () => {
    const diff = diffSides(
      side('console', [section('Default', 100)], 2808),
      side('board', [section('Default', 100)], 2123),
      'button'
    )
    expect(diff.consoleTotalHeight).toBe(2808)
    expect(diff.totalHeightDelta).toBe(685)
  })
})

describe('diffAll', () => {
  test('pairs the two sides of each slug, and sorts by slug', () => {
    const diffs = diffAll([
      { slug: 'b', side: 'console', sections: [], totalHeight: 1 },
      { slug: 'a', side: 'board', sections: [], totalHeight: 2 },
      { slug: 'a', side: 'console', sections: [], totalHeight: 2 },
    ])
    expect(diffs.map((d) => d.slug)).toEqual(['a', 'b'])
    expect(diffs[0]?.totalHeightDelta).toBe(0)
    expect(diffs[1]?.boardTotalHeight).toBeNull()
  })
})

describe('formatDiffRow', () => {
  test('renders an absent side as an em dash rather than a zero', () => {
    // A zero reads as "the board section is 0px tall", which is a measurement.
    // The board does not have the section at all, which is a different finding.
    const line = formatDiffRow(cleanRow({ boardHeight: null, delta: null, order: null }))
    expect(line).toContain('board      —')
    expect(line).not.toMatch(/board\s+0\b/)
  })

  test('names the section first, so the table scans down its left edge', () => {
    expect(formatDiffRow(cleanRow()).startsWith('Default')).toBe(true)
  })
})

describe('readSides', () => {
  test('reads a collected report back', () => {
    expect(
      readSides({ sides: [{ slug: 'a', side: 'console', sections: [], totalHeight: 1 }] })
    ).toHaveLength(1)
  })

  test('refuses a document that is not one', () => {
    expect(() => readSides({})).toThrow(/`sides` array/)
  })
})

describe('parseArgs', () => {
  test('carries the documented defaults', () => {
    const o = parseArgs([])
    expect(o.scheme).toBe('light')
    expect(o.diff).toBe(false)
    expect(o.requireBoardFonts).toBe(false)
    expect(o.only).toEqual([])
    expect(o.boards).toBeUndefined()
  })

  test('refuses a scheme it cannot render', () => {
    expect(() => parseArgs(['--scheme', 'sepia'])).toThrow(/light or dark/)
  })

  test('an unparsed --only FAILS rather than widening to every page', () => {
    // The `capture-console.ts` lesson: the two outcomes of "narrow this to one
    // page" are one page or an error, and "every page" is neither.
    expect(() => parseArgs(['--only'])).toThrow(/no value could be read/)
    expect(parseArgs(['--only=button']).only).toEqual(['button'])
  })

  test('reads a repeated --only in either spelling', () => {
    expect(parseArgs(['--only', 'a', '--only=b']).only).toEqual(['a', 'b'])
  })
})

describe('chromeOf', () => {
  test('splits the non-section height three ways, and the parts sum', () => {
    // 60 before, 20 between, 40 after; sections 100 + 200.
    const sections = [section('A', 100, 0, 60), section('B', 200, 0, 180)]
    const chrome = chromeOf(sections, 420)
    expect(chrome.unmatched).toBe(120)
    expect(chrome.beforeFirst).toBe(60)
    expect(chrome.between).toEqual([20])
    expect(chrome.afterLast).toBe(40)
    expect(chrome.residual).toBe(0)
  })

  test('a page with no sections is all chrome', () => {
    expect(chromeOf([], 900)).toMatchObject({ unmatched: 900, beforeFirst: 900, afterLast: 0 })
  })

  test('does NOT clamp an overlap away', () => {
    // Two sections that overlap are a real anomaly. A max(0, …) would hide it
    // AND silently break the identity the three parts are supposed to satisfy,
    // so the negative gap is reported and `residual` stays 0.
    const chrome = chromeOf([section('A', 100, 0, 0), section('B', 100, 0, 50)], 150)
    expect(chrome.between).toEqual([-50])
    expect(chrome.residual).toBe(0)
  })
})

describe('the chrome delta — sections match, page does not', () => {
  test('identical sections, 100px more padding on top', () => {
    // The defect this closes: the report measures `<h2>`-headed regions, so a
    // page can match on EVERY section and still be hundreds of pixels apart
    // with nothing in the report to explain it. `brand` and `popover` sat at
    // dh +658 and +644 exactly like this.
    const sections = [section('Palette', 100, 1, 0), section('Marks', 200, 2, 100)]
    const consoleSide: SideStructure = {
      slug: 'brand',
      side: 'console',
      totalHeight: 400,
      // …the SAME sections, pushed down by 100px of heading strip.
      sections: sections.map((s) => ({ ...s, top: s.top + 100 })),
    }
    const boardSide: SideStructure = {
      slug: 'brand',
      side: 'board',
      totalHeight: 300,
      sections,
    }
    const diff = diffSides(consoleSide, boardSide, 'brand')

    // G3 still passes — every section agrees on height, drawings and order…
    expect(diff.structural).toBe(0)
    // …and the 100px is now named rather than unaccounted for.
    expect(diff.chromeDelta).toBe(100)
    expect(diff.chrome.console?.beforeFirst).toBe(100)
    expect(diff.chrome.board?.beforeFirst).toBe(0)
    expect(diff.totalHeightDelta).toBe(100)
  })

  test('structural keeps its meaning: chrome never enters it', () => {
    // G3 is about sections. Folding chrome into it would make one number
    // answer two questions and cost the review the distinction.
    const diff = diffSides(
      { slug: 'x', side: 'console', totalHeight: 900, sections: [section('A', 100, 1, 0)] },
      { slug: 'x', side: 'board', totalHeight: 100, sections: [section('A', 100, 1, 0)] },
      'x'
    )
    expect(diff.structural).toBe(0)
    expect(diff.chromeDelta).toBe(800)
  })

  test('an absent side leaves the delta null rather than fabricating one', () => {
    const diff = diffSides(
      { slug: 'x', side: 'console', totalHeight: 400, sections: [section('A', 100)] },
      undefined,
      'x'
    )
    expect(diff.chromeDelta).toBeNull()
    expect(diff.chrome.board).toBeNull()
  })
})

describe('formatChromeLine', () => {
  test('names all three parts and the signed delta', () => {
    const diff = diffSides(
      {
        slug: 'brand',
        side: 'console',
        totalHeight: 400,
        sections: [section('A', 100, 0, 100), section('B', 200, 0, 200)],
      },
      {
        slug: 'brand',
        side: 'board',
        totalHeight: 300,
        sections: [section('A', 100, 0, 0), section('B', 200, 0, 100)],
      },
      'brand'
    )
    const line = formatChromeLine(diff)
    expect(line).toContain('chrome')
    expect(line).toContain('before 100')
    expect(line).toContain('+100')
  })
})

const tnode = (
  name: string,
  top: number,
  height: number,
  children: readonly ComponentNode[] = [],
  stamped = true
): ComponentNode => ({
  name,
  stamped,
  top,
  height,
  drawings: children.length,
  children,
})

const asSide = (sideName: 'console' | 'board', tree: readonly ComponentNode[]): SideStructure =>
  side(
    sideName,
    contentNodesOf(tree).map((n) => ({
      id: null,
      title: n.name,
      top: n.top,
      height: n.height,
      drawings: n.drawings,
      ...(n.stamped ? {} : { stamped: false }),
    })),
    778
  )

/**
 * TEMPLATE MODE — the layout wrapper case, end to end through the join.
 *
 * A live app wraps its sidebar and main column in one layout `container`, so an
 * undescended live side reads ONE top-level node against the board's five
 * siblings. These trees are that shape, synthetic.
 */
describe('template mode — the join ranks content, not the shell', () => {
  const board = [
    tnode('sidebar', 0, 778),
    tnode('kpi', 64, 93),
    tnode('filter-bar', 173, 64),
    tnode('kanban', 253, 525),
  ]

  test('a live shell container around the same components passes G3', () => {
    const live = [
      tnode('container', 0, 778, [
        tnode('sidebar', 0, 778),
        tnode('container', 0, 778, [
          tnode('kpi', 64, 93),
          tnode('filter-bar', 173, 64),
          tnode('kanban', 253, 525),
        ]),
      ]),
    ]
    const page = diffSides(asSide('console', live), asSide('board', board), 'deals-a')
    expect(page.rows.map((r) => r.section)).toEqual(['sidebar', 'kpi', 'filter-bar', 'kanban'])
    expect(page.structural).toBe(0)
  })

  test('without the descent the same trees fail every row — the defect this closes', () => {
    const live = [tnode('container', 0, 778, [tnode('sidebar', 0, 778)])]
    const page = diffSides(
      side('console', [section('container', 778, 1)]),
      asSide('board', board),
      'deals-a'
    )
    expect(page.structural).toBe(5)
    expect(contentNodesOf(live).map((n) => n.name)).toEqual(['sidebar'])
  })

  test('an unstamped live island pairs with its board component and reads `unstamped`', () => {
    const live = [
      tnode('container', 0, 778, [
        tnode('sidebar', 0, 778),
        tnode('kpi', 64, 93),
        tnode('filter-bar', 173, 64, [], false),
        tnode('kanban', 253, 525),
      ]),
    ]
    const page = diffSides(asSide('console', live), asSide('board', board), 'deals-a')
    const row = page.rows.find((r) => r.section === 'filter-bar')
    expect(row).toMatchObject({ delta: 0, order: 0, unstamped: 'console' })
    expect(isCleanRow(row as DiffRow)).toBe(false)
    expect(page.structural).toBe(1)
    expect(formatDiffRow(row as DiffRow)).toContain('unstamped (console)')
  })
})

/**
 * DEC-183: the record-bound grid is stamped `data-table` and the Gantt
 * `data-timeline`, where the board says `table` and `timeline`. The stamps stay;
 * the harness maps — and only in template mode.
 */
describe('template mode — the stamp vocabulary (DEC-183)', () => {
  const board = side('board', [section('table', 300, 0), section('timeline', 200, 0, 300)])
  const live = side('console', [
    section('data-table', 300, 0),
    section('data-timeline', 200, 0, 300),
  ])

  test('a live data-table and data-timeline pair with the board table and timeline', () => {
    const page = diffSides(live, board, 'grid', canonicalLiveType)
    expect(page.structural).toBe(0)
    expect(page.rows.map((r) => [r.section, r.liveType])).toEqual([
      ['table', 'data-table'],
      ['timeline', 'data-timeline'],
    ])
  })

  test('without the vocabulary the same sides read as four one-sided rows', () => {
    expect(diffSides(live, board, 'grid').structural).toBe(4)
  })

  test('a row whose stamp is already board vocabulary carries no liveType', () => {
    const page = diffSides(side('console', [section('table', 300)]), board, 'g', canonicalLiveType)
    expect(page.rows[0]?.liveType).toBeUndefined()
  })

  test('diffAll forwards the vocabulary, and the row names the live surface', () => {
    const [page] = diffAll(
      [
        { ...live, slug: 'g' },
        { ...board, slug: 'g' },
      ],
      canonicalLiveType
    )
    expect(page?.structural).toBe(0)
    const dirty = diffSides(
      side('console', [section('data-table', 280)]),
      board,
      'g',
      canonicalLiveType
    )
    expect(formatDiffRow(dirty.rows[0] as DiffRow)).toContain('live data-table')
  })
})

describe('template mode — unstamped hooks (DEC-211 point 4)', () => {
  test("the live side's excluded hooks ride onto the page verdict, and do not enter it", () => {
    const page = diffSides(
      { ...side('console', [section('code', 100)]), unstampedHooks: { markdown: 1, alert: 2 } },
      side('board', [section('code', 100)]),
      'docs-a'
    )
    expect(page.structural).toBe(0)
    expect(page.unstampedHooks).toEqual({ markdown: 1, alert: 2 })
  })

  test('a zero census still rides along, so the report can print `none`', () => {
    const page = diffSides(
      { ...side('console', [section('code', 100)]), unstampedHooks: {} },
      side('board', [section('code', 100)]),
      'docs-a'
    )
    expect(page.unstampedHooks).toEqual({})
  })

  test('no census, no field — a config without hooks reports as before', () => {
    const page = diffSides(
      side('console', [section('code', 100)]),
      side('board', [section('code', 100)]),
      'x'
    )
    expect(page.unstampedHooks).toBeUndefined()
  })
})

describe('template mode — unrendered stamps', () => {
  test("each side's census rides onto the page verdict, and does not enter it", () => {
    const page = diffSides(
      { ...side('console', [section('code', 100)]), unrenderedStamps: { drawer: 1 } },
      { ...side('board', [section('code', 100)]), unrenderedStamps: {} },
      'docs-a'
    )
    expect(page.structural).toBe(0)
    expect(page.unrenderedStamps).toEqual({ console: { drawer: 1 }, board: {} })
  })

  test('a side without a census reads null', () => {
    const page = diffSides(
      undefined,
      { ...side('board', [section('code', 100)]), unrenderedStamps: {} },
      'docs-a'
    )
    expect(page.unrenderedStamps).toEqual({ console: null, board: {} })
  })

  test('no census on either side, no field — a report from before it existed re-diffs as before', () => {
    const page = diffSides(
      side('console', [section('code', 100)]),
      side('board', [section('code', 100)]),
      'x'
    )
    expect(page.unrenderedStamps).toBeUndefined()
  })
})

describe('template mode — drawn-only', () => {
  const summary = { unfiltered: 35, excluded: { text: 20, icon: 4, link: 9 } }

  test("the console side's summary rides onto the page verdict", () => {
    const page = diffSides(
      { ...side('console', [section('code', 100)]), drawnOnly: summary },
      side('board', [section('code', 100)]),
      'readme-a'
    )
    expect(page.structural).toBe(0)
    expect(page.drawnOnly).toEqual(summary)
  })

  test('the line prints the compared count, the UNFILTERED count and the exclusions', () => {
    const page = diffSides(
      { ...side('console', [section('code', 100)]), drawnOnly: summary },
      side('board', [section('code', 100)]),
      'readme-a'
    )
    const line = formatDrawnOnlyLine(page, 1)
    expect(line).toContain('live 1 of 35 component(s) compared')
    expect(line).toContain('excluded text 20, link 9, icon 4')
  })

  test('no summary, no line — the default report is unchanged', () => {
    const page = diffSides(
      side('console', [section('code', 100)]),
      side('board', [section('code', 100)]),
      'x'
    )
    expect(page.drawnOnly).toBeUndefined()
    expect(formatDrawnOnlyLine(page, 1)).toBeUndefined()
  })

  test('parseArgs reads the flag, and it is off by default', () => {
    expect(parseArgs([]).drawnOnly).toBe(false)
    expect(parseArgs(['--drawn-only']).drawnOnly).toBe(true)
  })
})

describe('assertDrawnOnlyUsable', () => {
  const templateReport = { selectors: { name: { board: 'data-kit' } }, sides: [] }

  test('passes when the flag is off, whatever else is true', () => {
    expect(() => {
      assertDrawnOnlyUsable({ drawnOnly: false, from: undefined, selectors: undefined }, undefined)
    }).not.toThrow()
  })

  test('refuses console mode', () => {
    expect(() => {
      assertDrawnOnlyUsable({ drawnOnly: true, from: undefined, selectors: undefined }, undefined)
    }).toThrow('template mode only')
  })

  test('accepts a template collection', () => {
    expect(() => {
      assertDrawnOnlyUsable({ drawnOnly: true, from: undefined, selectors: 's.json' }, undefined)
    }).not.toThrow()
  })

  test('refuses to re-diff a report collected without it — the live tree is not in it', () => {
    expect(() => {
      assertDrawnOnlyUsable(
        { drawnOnly: true, from: 'r.json', selectors: undefined },
        templateReport
      )
    }).toThrow('Re-collect with --drawn-only')
  })

  test('re-diffs a report collected with it', () => {
    expect(() => {
      assertDrawnOnlyUsable(
        { drawnOnly: true, from: 'r.json', selectors: undefined },
        { ...templateReport, drawnOnly: true }
      )
    }).not.toThrow()
  })

  test('refuses a console report', () => {
    expect(() => {
      assertDrawnOnlyUsable(
        { drawnOnly: true, from: 'r.json', selectors: undefined },
        { selectors: { section: {}, drawing: {} }, sides: [] }
      )
    }).toThrow('console report')
  })
})

describe('isTemplateReport', () => {
  test('tells a template report from a console one by its selectors block', () => {
    expect(isTemplateReport({ selectors: { name: {} } })).toBe(true)
    expect(isTemplateReport({ selectors: { section: {}, drawing: {} } })).toBe(false)
    expect(isTemplateReport(null)).toBe(false)
  })
})

describe('via aria-controls — the row says where its geometry came from', () => {
  test('a live section read through aria-controls is flagged on its row, and printed', () => {
    const drawer: StructureSection = { ...section('record-drawer', 900), via: 'aria-controls' }
    const diff = diffSides(
      side('console', [drawer]),
      side('board', [section('record-drawer', 900)]),
      'x'
    )
    expect(diff.rows[0]?.via).toEqual(['console'])
    // The redirect is not a difference: a matching height is still a clean row.
    expect(diff.structural).toBe(0)
    expect(formatDiffRow(diff.rows[0] as DiffRow)).toEndWith('  via aria-controls (console)')
  })

  test('a row with no redirect prints nothing about it', () => {
    const diff = diffSides(
      side('console', [section('card', 100)]),
      side('board', [section('card', 100)]),
      'x'
    )
    expect(diff.rows[0]?.via).toBeUndefined()
    expect(formatDiffRow(diff.rows[0] as DiffRow)).not.toContain('aria-controls')
  })
})
