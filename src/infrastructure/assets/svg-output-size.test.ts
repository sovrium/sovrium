/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { fittedSvgSize, intrinsicSvgSize } from './svg-output-size'
import { makeSvgRasterizer } from './svg-rasterizer-live'

/**
 * An SVG is measured before it is drawn: past 16,384 pixels
 * on a side or 40 megapixels in all, it is refused with
 * `render_limit_exceeded` before resvg allocates anything.
 */

const svg = (attributes: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}><rect width="10" height="10"/></svg>`

describe('intrinsicSvgSize', () => {
  test.each([
    ['width="400" height="200"', { width: 400, height: 200 }],
    ['width="2in" height="1in"', { width: 192, height: 96 }],
    ['width="30pt" height="15pt"', { width: 40, height: 20 }],
    ['viewBox="0 0 800 600"', { width: 800, height: 600 }],
    ['width="400" viewBox="0 0 800 600"', { width: 400, height: 600 }],
    ['height="300" viewBox="0,0,800,600"', { width: 800, height: 300 }],
    ['width="10em" height="2ex"', { width: 120, height: 12 }],
    ['width="50%" height="100%" viewBox="0 0 800 600"', { width: 400, height: 600 }],
    ['stroke-width="9000" width="40" height="20"', { width: 40, height: 20 }],
  ])('%s', (attributes, expected) => {
    expect(intrinsicSvgSize(svg(attributes))).toEqual(expected)
  })

  test('a commented-out root does not stand for the real one', () => {
    expect(
      intrinsicSvgSize(`<!-- <svg width="1" height="1"> -->${svg('width="900" height="90"')}`)
    ).toEqual({ width: 900, height: 90 })
  })

  test('comments are removed in one left-to-right pass, as an XML parser reads them', () => {
    // Removing the inner comment must not assemble an outer one that hides the real root.
    expect(intrinsicSvgSize(`<!<!-- x -->-- ${svg('width="900" height="90"')}`)).toEqual({
      width: 900,
      height: 90,
    })
    // A comment ends at the FIRST `-->`: the second root is outside it.
    expect(
      intrinsicSvgSize(`<!-- <!-- <svg width="1" height="1"> -->${svg('width="70" height="7"')}-->`)
    ).toEqual({ width: 70, height: 7 })
    expect(intrinsicSvgSize(`<!----><!-- a -- b --->${svg('width="5" height="6"')}`)).toEqual({
      width: 5,
      height: 6,
    })
  })

  test('an unterminated comment is kept as written', () => {
    expect(intrinsicSvgSize(`${svg('width="8" height="9"')}<!-- never closed`)).toEqual({
      width: 8,
      height: 9,
    })
  })

  test('many comments are removed in linear time', () => {
    const started = performance.now()
    expect(
      intrinsicSvgSize('<!--<!---->-->'.repeat(100_000) + svg('width="3" height="4"'))
    ).toEqual({ width: 3, height: 4 })
    expect(performance.now() - started).toBeLessThan(1000)
  })

  test('with no viewBox, a missing side is estimated at 100 (resvg re-checks its own reading)', () => {
    expect(intrinsicSvgSize(svg('width="50%"'))).toEqual({ width: 100, height: 100 })
  })

  test('text with no svg root has no size', () => {
    expect(intrinsicSvgSize('<p>not an svg</p>')).toBeUndefined()
  })
})

describe('fittedSvgSize', () => {
  test('a requested width or height scales the other side, proportions kept', () => {
    expect(fittedSvgSize({ width: 400, height: 200 }, { width: 1200 })).toEqual({
      width: 1200,
      height: 600,
    })
    expect(fittedSvgSize({ width: 400, height: 200 }, { height: 100 })).toEqual({
      width: 200,
      height: 100,
    })
    expect(fittedSvgSize({ width: 400, height: 200 }, {})).toEqual({ width: 400, height: 200 })
  })
})

describe('the rasterizer refuses an oversized SVG before drawing it', () => {
  const rasterizer = makeSvgRasterizer({ systemSans: () => Promise.resolve(undefined) })
  const rasterize = (text: string, options = {}) =>
    Effect.runPromise(Effect.result(rasterizer.rasterize(text, options)))

  test.each([
    ['a side past 16,384 pixels', svg('width="20000" height="10"'), {}, 'side limit'],
    ['an area past 40 megapixels', svg('viewBox="0 0 10000 10000"'), {}, 'area limit'],
    [
      'a drawing that sizes an SVG with no size of its own',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="30000" height="30000"/></svg>',
      {},
      'side limit',
    ],
    [
      'a requested width that scales past the limit',
      svg('width="10" height="10000"'),
      { width: 9000 },
      'side limit',
    ],
  ])('%s', async (_label, text, options, limit) => {
    const result = await rasterize(text, options)
    expect(result._tag).toBe('Failure')
    const message = result._tag === 'Failure' ? result.failure.message : ''
    expect(message).toContain('render_limit_exceeded')
    expect(message).toContain(limit)
  })

  test('an SVG within the limits renders (the control)', async () => {
    const result = await rasterize(svg('width="400" height="200"'))
    expect(result._tag).toBe('Success')
    expect(result._tag === 'Success' ? [result.success.width, result.success.height] : []).toEqual([
      400, 200,
    ])
  })
})
