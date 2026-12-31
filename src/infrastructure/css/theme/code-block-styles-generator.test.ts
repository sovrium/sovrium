/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bundledThemes } from 'shiki'
import { contrastRatio } from '@/domain/kernel/color/color-contrast'
import { generateCodeBlockStyles } from './code-block-styles-generator'

/**
 * ─── WHY THIS FILE EXISTS AT ALL
 *
 * The renderer reads `lineNumbers` and emits `data-line-numbers="true"`, and
 * the stylesheet has to match that SAME string. Without a matching rule
 * everything else stays green — the config validates, the types check, the
 * attribute is in the DOM — and the option does nothing.
 *
 * An E2E spec cannot assert it: it sees the attribute and it sees the numbers,
 * and a gutter painted by no rule at all still renders three `<span>`s in the
 * DOM. The link between producer and stylesheet is only observable here.
 */
describe('generateCodeBlockStyles — line-number gutter', () => {
  const css = generateCodeBlockStyles()

  test('should style the very attribute the renderer emits', () => {
    // `code-block-component.tsx` writes `data-line-numbers="true"` on the
    // `<pre>`. If either side is renamed without the other, this fails — which
    // is the whole point of pinning it.
    expect(css).toContain('pre[data-line-numbers]')
  })

  test('should style the gutter and its numbers by the markers the renderer emits', () => {
    expect(css).toContain('[data-line-numbers-gutter]')
    expect(css).toContain('[data-line-number]')
    expect(css).toContain('[data-code-lines]')
  })

  test('should lay the gutter out as a column beside the code, not above it', () => {
    // A `<pre>` is not a flex container by default, so without this the numbers
    // would stack ABOVE the snippet as one block of digits.
    const gutter = css.slice(css.indexOf('pre[data-line-numbers] {'))
    expect(gutter).toContain('display: flex')
    expect(gutter).toContain('display: block')
  })

  test('should keep the gutter out of a hand-made selection', () => {
    // The copy BUTTON excludes the numbers structurally (it reads the `<code>`,
    // which the gutter sits outside of). A reader dragging a selection by hand
    // is the other path onto the clipboard, and only CSS can close it.
    expect(css).toContain('user-select: none')
  })

  test('should not let the numbers scroll away from the code they number', () => {
    // The overflow belongs to the code side: sharing one scroller would slide
    // the gutter out of view on exactly the long lines a reader needs it for.
    const codeSide = css.slice(css.indexOf('pre[data-line-numbers] > [data-code-lines]'))
    expect(codeSide).toContain('overflow-x: auto')
  })

  test('should keep emitting the frame and token chrome beside it', () => {
    // A positive control: the gutter block is appended to a composed stylesheet,
    // so a mistake in the composition would be invisible to every assertion
    // above while silently dropping the frame chrome.
    expect(css).toContain('figure[data-code-frame] figcaption')
    expect(css).toContain('pre.shiki {')
  })
})

/**
 * ─── AND WHY IT COVERS THE DARK ARM TOO ────────────────────────────────────
 *
 * The same producer/consumer link, one scheme over: the highlighter writes
 * `tok-dark-XXXXXX` onto a span and this generator has to match that exact
 * string, under the dark half of the default pair (`github-dark`).
 */
describe('generateCodeBlockStyles — dark colour scheme', () => {
  const pair = generateCodeBlockStyles()

  test('should match the very class the highlighter writes for the dark half', () => {
    // `styleToDarkColorClass` uppercases the hex and prefixes `tok-dark-`.
    // Nothing else in the product asserts that these two spellings agree.
    expect(pair).toContain('span.tok-dark-F97583')
  })

  test('should pin the chrome to the dark theme rather than to a page token', () => {
    // `--color-muted` does darken with the scheme, to a mid grey
    // that leaves a dark theme's brightest ink at 4.14:1. The chrome has to come
    // from the same design the ink does.
    expect(pair).toContain('background-color: #0d0d0d')
    expect(pair).not.toContain("[data-theme='dark']) pre.shiki {\n    background-color: var(")
  })

  test('should clear the light palette off every token before repainting', () => {
    // Without the reset a token the dark palette ships no curated rule for keeps
    // the LIGHT palette's colour on a near-black ground, at 1.27:1.
    expect(pair).toContain('pre.shiki code span {\n    color: inherit;\n  }')
  })

  test('should keep the light-theme hook that names the light half', () => {
    expect(pair).toContain('pre.shiki.github-light {')
  })
})

describe('generateCodeBlockStyles — contrast floors', () => {
  test('should darken the github-light tokens that fall under 4.5:1', () => {
    const css = generateCodeBlockStyles()
    expect(css).toContain('pre.shiki:where(.github-light) .tok-D73A49 { color: #CF222E; }')
    expect(css).toContain('pre.shiki:where(.github-light) .tok-6A737D { color: #59636E; }')
    expect(css).toContain('pre.shiki:where(.github-light) .tok-22863A { color: #197532; }')
  })

  test('should raise the dark arm too, under github-dark', () => {
    expect(generateCodeBlockStyles()).toContain('span.tok-dark-6A737D { color: #7D8590; }')
  })
})

/**
 * Every foreground `github-light` declares, as the hex the highlighter writes
 * into a `tok-` class — the upper bound of what a light token can carry,
 * whatever the grammar.
 */
const lightPalette = async (): Promise<readonly string[]> => {
  const theme = (await bundledThemes['github-light']()).default
  const declared = [
    theme.colors?.['editor.foreground'],
    ...(theme.tokenColors ?? []).map((entry) => entry.settings.foreground),
  ]
  return [
    ...new Set(
      declared
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.replace('#', '').toUpperCase())
    ),
  ]
}

/**
 * The light block's ground as a browser paints it on the default design:
 * `--color-muted`, as the light-scheme contrast spec measures it.
 */
const LIGHT_GROUND = '#f3f3f3'

/** The colour a light `tok-` class is painted in: its floor if it has one, else its own rule. */
const lightPaint = (css: string, hex: string): string | undefined => {
  const floor = new RegExp(
    String.raw`pre\.shiki:where\(\.github-light\) \.tok-${hex} \{ color: (#[0-9A-F]{6}); \}`
  ).exec(css)
  const own = new RegExp(String.raw`^  \.tok-${hex} \{ color: (#[0-9A-F]{6}); \}`, 'm').exec(css)
  return (floor ?? own)?.[1]
}

describe('generateCodeBlockStyles — the light theme paints its whole palette', () => {
  test('emits a light rule for every colour github-light declares', async () => {
    const css = generateCodeBlockStyles()
    const palette = await lightPalette()
    expect(palette.length).toBeGreaterThan(0)
    expect(palette.filter((hex) => lightPaint(css, hex) === undefined)).toEqual([])
  })

  test('paints every one of them at 4.5:1 or more on the light block', async () => {
    const css = generateCodeBlockStyles()
    const below = (await lightPalette())
      .map((hex) => [hex, contrastRatio(lightPaint(css, hex) ?? '#ffffff', LIGHT_GROUND)] as const)
      .filter(([, ratio]) => (ratio ?? 0) < 4.5)
    expect(below).toEqual([])
  })

  test('darkens the variable orange to the nearest tone of its hue that reaches 4.5:1', () => {
    expect(generateCodeBlockStyles()).toContain(
      'pre.shiki:where(.github-light) .tok-E36209 { color: #B74F07; }'
    )
  })
})

describe('generateCodeBlockStyles — the dark theme keeps its own palette', () => {
  test('emits a dark rule for every colour of the palette, beyond the curated list', () => {
    const css = generateCodeBlockStyles(['FF7B72', 'D2A8FF'])
    expect(css).toContain('span.tok-dark-FF7B72 { color: #FF7B72; }')
    expect(css).toContain('span.tok-dark-D2A8FF { color: #D2A8FF; }')
  })

  test('raises a palette colour under 4.5:1 on the dark chrome toward the chrome ink', () => {
    const css = generateCodeBlockStyles(['333333'])
    const rule = /span\.tok-dark-333333 \{ color: (#[0-9A-F]{6}); \}/.exec(css)
    expect(rule?.[1]).toBeDefined()
    expect(rule?.[1]).not.toBe('#333333')
  })
})

describe('generateCodeBlockStyles — Code Block size', () => {
  const css = generateCodeBlockStyles()

  test('should shrink the content of a block whose frame says data-size="sm"', () => {
    // The renderers write `data-size` on the `<figure>`; `pre.shiki` declares
    // its size unlayered, so only a rule here can draw the smaller block.
    const at = css.indexOf('figure[data-size="sm"] pre[data-slot="code-block-content"]')
    expect(at).toBeGreaterThanOrEqual(0)
    expect(css.slice(at, css.indexOf('}', at))).toContain('font-size: 0.75rem')
  })
})

describe('generateCodeBlockStyles — the roles a design colours', () => {
  const ROLE_RULE = /\.tok-(?:comment|keyword|string|constant|function|tag|variable)\b/

  test('emits no role rule when the design declares no `code`', () => {
    expect(generateCodeBlockStyles([])).not.toMatch(ROLE_RULE)
    expect(generateCodeBlockStyles([], {})).toBe(generateCodeBlockStyles([]))
  })

  test('paints each declared role in its colour token, and only the declared ones', () => {
    const css = generateCodeBlockStyles([], { tokens: { comment: 'lichen', keyword: 'clay' } })
    expect(css).toContain(
      'html:is(*, .dark) pre.shiki code span.tok-comment.tok-comment { color: var(--color-lichen); }'
    )
    expect(css).toContain('span.tok-keyword.tok-keyword { color: var(--color-clay); }')
    expect(css).not.toContain('.tok-string')
  })

  test('comes after the dark arm, so it wins by source order as well as by specificity', () => {
    const css = generateCodeBlockStyles([], { tokens: { comment: 'lichen' } })
    expect(css.indexOf('span.tok-comment')).toBeGreaterThan(css.lastIndexOf('span.tok-dark-'))
  })

  test('writes no rule for a token name that is not a bare CSS identifier', () => {
    expect(generateCodeBlockStyles([], { tokens: { comment: 'a;b' } })).not.toMatch(ROLE_RULE)
  })
})
