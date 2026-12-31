/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { generateMarqueeStyles } from './marquee-styles-generator'

describe('generateMarqueeStyles', () => {
  const css = generateMarqueeStyles()

  test('emits one keyframe set per axis', () => {
    expect(css).toContain('@keyframes sv-marquee-x')
    expect(css).toContain('@keyframes sv-marquee-y')
    expect(css).toContain('translateX(-50%)')
    expect(css).toContain('translateY(-50%)')
  })

  test('the track loops FOREVER at the schema-supplied duration', () => {
    // `animation-iteration-count: infinite` is what separates a marquee from an
    // entrance animation, which resolves to 1 iteration and settles.
    expect(css).toContain('animation-iteration-count: infinite')
    expect(css).toContain('animation-duration: var(--sv-marquee-duration, 30s)')
  })

  test('the gap sits on the GROUP, never on the track', () => {
    // A gap on the track would make the 50% translate under-shoot by half a gap,
    // and the band would visibly jump once per cycle — a defect no screenshot
    // catches, because it only shows at the seam.
    const group = css.slice(css.indexOf('[data-marquee-group] {'))
    expect(group).toContain('gap: var(--sv-marquee-gap, 0px)')
    const track = css.slice(
      css.indexOf('[data-marquee-track] {'),
      css.indexOf('[data-marquee-group] {')
    )
    expect(track).not.toContain('gap:')
  })

  test('each group is at least one VIEWPORT wide, resolved via container units', () => {
    // A percentage would be circular against the track's own `max-content` width
    // and resolve to zero during intrinsic sizing; `cqw` resolves against the
    // viewport, which is made an inline-size container for exactly this reason.
    expect(css).toContain('container-type: inline-size')
    expect(css).toContain('min-width: 100cqw')
  })

  test('pause covers pointer, keyboard focus, and the explicit control', () => {
    expect(css).toContain("[data-marquee-pause-on-hover='true'] [data-marquee-track]:hover")
    expect(css).toContain("[data-marquee-pause-on-hover='true']:focus-within [data-marquee-track]")
    expect(css).toContain("[data-marquee-paused='true'] [data-marquee-track]")
    expect(css).toContain('animation-play-state: paused')
  })

  test('reduced motion STOPS the loop and makes the band scrollable by hand', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    // Not "slower": a marquee that merely slows down is still perpetual motion.
    expect(reduced).toContain('animation: none')
    // And no content is dropped to achieve stillness — the overflow stays reachable.
    expect(reduced).toContain('overflow-x: auto')
  })
})
