/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The drawing selectors, against a fixture DOM.
 *
 * ## A real CSS engine, and NOT a browser
 *
 * What this asserts IS selector semantics — that
 * `[data-design-specimen][data-design-state]` is an intersection rather than a
 * union, that an attribute selector matches its name exactly so
 * `data-design-state-source` is not `data-design-state`, and that a comma union
 * returns each element ONCE however many of its terms match. A hand-rolled
 * matcher would test the matcher, so a real engine is required.
 *
 * `Bun.HTMLRewriter` (lol-html) is that engine, and it is the right one here for
 * three reasons: it needs no new dependency, it runs in milliseconds rather than
 * the ~26 s a Chromium launch costs, and `eslint/testing.config.ts` bans
 * `@playwright/test` from every `*.test.ts` — a rule this file has no business
 * carving an exception in.
 *
 * It is a STREAMING engine, so it matches on open tags and supports attribute
 * selectors, compounds, descendant combinators and comma unions — everything
 * these selectors use, and nothing they do not. Every count below is also what
 * Chromium gives on the same fixtures, the dedup case included.
 *
 * ## What the fixtures encode
 *
 * The exact nesting the console authors in the design-system pages' JSON
 * sidecars (`src/admin/config/pages/design-system/*.page.json`): the preview
 * card and the drawing block, plus the States-cell shape. Both shapes, plus
 * every decoy that has caused a miscount or would cause one: the option
 * wrapper outside the card, the specimen article inside it, the Foundations
 * state chip, and the two look-alike attribute names.
 *
 * @see scripts/harness/console-capture/structure-report.ts
 */

import { describe, expect, test } from 'bun:test'
import { DRAWING_SELECTOR, SECTION_SELECTOR } from './structure-report'

/**
 * One console section holding exactly TWO drawings, and four things that are
 * not drawings.
 *
 * The two drawings are the two shapes the page authors:
 *
 * 1. an option showcase — `drawingBlock` emits `[data-design-option]`, which
 *    wraps `previewCard`'s `[data-design-preview-card]`, which wraps an
 *    `<article data-design-specimen>`. THREE nested markers, one drawing.
 * 2. a States cell — `statesSection` emits ONE `<article>` carrying both
 *    `data-design-specimen` and `data-design-state`, with no card anywhere.
 */
const CONSOLE_FIXTURE = `
<section data-design-section="design-system-type-rendering">
  <h2>Rendering</h2>

  <div data-design-option="rowHeight: short">
    <span>rowHeight: short</span>
    <div data-design-preview-card="true">
      <article data-design-specimen="table" data-testid="design-system-specimen-table-default">
        <span>the drawing</span>
      </article>
    </div>
  </div>

  <article data-design-specimen="input" data-design-state="hover" data-design-state-source="depicted">
    <span>hover</span>
  </article>

  <div data-design-state="error"><span>Foundations state chip</span></div>
  <article data-design-specimen-state="refused"><span>a refusal marker</span></article>
  <div data-design-state-vocabulary="true"><span>the vocabulary block</span></div>
  <div data-design-option-section="rows"><span>a section marker, not a drawing</span></div>
</section>`

/**
 * One board section holding exactly TWO drawings, in the generator's two cell
 * shapes: `preview()`'s ordinary card and the round-28 refused-state cell.
 */
const BOARD_FIXTURE = `
<section id="states">
  <h2>States</h2>
  <div class="region" data-cell style="padding:40px 24px"><span>the drawing</span></div>
  <div data-cell style="border:1px dashed #d3d3d3"><span class="mono">Default</span></div>
  <div class="rl"><span>a rail entry, not a drawing</span></div>
</section>`

/** How many elements a selector matches in a fixture — one match per element. */
const countIn = (html: string, selector: string): number => {
  let matched = 0
  new HTMLRewriter()
    .on(selector, {
      element() {
        matched += 1
      },
    })
    .transform(new Response(html))
  return matched
}

describe('DRAWING_SELECTOR.console', () => {
  test('counts BOTH kinds of drawing, each exactly once', () => {
    // The whole contract in one number: one option showcase + one States cell
    // = 2. Not 1 (the States cell missed) and not 3 (the option double-counted).
    expect(countIn(CONSOLE_FIXTURE, DRAWING_SELECTOR.console)).toBe(2)
  })

  test('TRAP 2 — the shipped narrow selector reports the States cell as zero', () => {
    // A narrower selector: it reads 1 where the truth is 2.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-preview-card]')).toBe(1)
  })

  test('TRAP 1 — a union with the specimen DOUBLES the showcase', () => {
    // 3 where the truth is 2: the card and the article inside it are one
    // drawing, and both match.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-preview-card], [data-design-specimen]')).toBe(3)
  })

  test('TRAP 1 again, and this one HIDES ITSELF: two errors that cancel', () => {
    // `[data-design-preview-card], [data-design-option]` returns 2 on this
    // fixture — the correct total, arrived at wrongly. It counts the one option
    // drawing TWICE (the option wrapper and the card inside it) and the States
    // cell ZERO times, and the two errors cancel exactly.
    //
    // That is why the mechanism is asserted here and not the total: a selector
    // can agree with the truth on one page and be wrong on every other, and a
    // test written against the total alone would have licensed this one.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-preview-card], [data-design-option]')).toBe(2)
    // The proof that its 2 is one drawing twice: the card is a DESCENDANT of
    // the option, so the two matches are nested rather than siblings.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-option] [data-design-preview-card]')).toBe(1)
    // …and that it sees nothing at all in the States cell.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-state] [data-design-preview-card]')).toBe(0)
  })

  test('and a bare [data-design-state] union counts the Foundations chip too', () => {
    // 3, not 2 — which is why the second term is an INTERSECTION. The
    // Foundations board draws zero `[data-cell]`, so counting its state chips
    // would manufacture a divergence rather than find one.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-preview-card], [data-design-state]')).toBe(3)
  })

  test('attribute names match EXACTLY, so the three look-alikes stay out', () => {
    // `data-design-state-source`, `data-design-state-vocabulary` and
    // `data-design-specimen-state` all live in this tree and none of them is
    // `data-design-state`. Worth pinning before someone adds a fourth.
    expect(countIn(CONSOLE_FIXTURE, '[data-design-state]')).toBe(2)
    expect(countIn(CONSOLE_FIXTURE, '[data-design-specimen]')).toBe(2)
    expect(countIn(CONSOLE_FIXTURE, '[data-design-specimen-state]')).toBe(1)
  })

  test('a comma union returns an element ONCE however many terms match it', () => {
    // The property the whole selector rests on: the States cell matches
    // `[data-design-specimen][data-design-state]` and would also match a
    // hypothetical `[data-design-specimen]` term, yet counts once.
    expect(
      countIn(
        CONSOLE_FIXTURE,
        '[data-design-specimen][data-design-state], [data-design-specimen][data-design-state]'
      )
    ).toBe(1)
  })
})

describe('DRAWING_SELECTOR.board', () => {
  test('counts both cell shapes, each exactly once', () => {
    // The ordinary `preview()` card and the refused-state dashed cell. The
    // board was already right for both — see the selector's docblock.
    expect(countIn(BOARD_FIXTURE, DRAWING_SELECTOR.board)).toBe(2)
  })

  test('the refused cell has no `region` class, so class-based counting misses it', () => {
    // Why the marker is the attribute and not `.region`: three of the boards'
    // States strips are refused-state cells, which carry `data-cell` alone.
    expect(countIn(BOARD_FIXTURE, '.region')).toBe(1)
  })

  test('no console marker appears on a board, so the two sides cannot cross', () => {
    expect(countIn(BOARD_FIXTURE, DRAWING_SELECTOR.console)).toBe(0)
    expect(countIn(CONSOLE_FIXTURE, DRAWING_SELECTOR.board)).toBe(0)
  })
})

describe('SECTION_SELECTOR', () => {
  test("each side finds its own section, and not the other side's", () => {
    expect(countIn(CONSOLE_FIXTURE, SECTION_SELECTOR.console)).toBe(1)
    expect(countIn(BOARD_FIXTURE, SECTION_SELECTOR.console)).toBe(0)
    expect(countIn(BOARD_FIXTURE, SECTION_SELECTOR.board)).toBe(1)
  })
})
