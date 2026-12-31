/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildDesignSystem } from '@/domain/models/app/design/design-system-service'
import { coverBlocks, coverPreview } from './claude-design-cover-export'

const documentOf = (design: (typeof AppSchema.Encoded)['design']) =>
  buildDesignSystem(Schema.decodeSync(AppSchema)({ name: 'harbour-ops', design }), 'light')

describe('coverBlocks', () => {
  test('the primary first, then the brand colours, then neutrals, four in all', () => {
    expect(coverBlocks(documentOf({ colors: { primary: '#1d4ed8', signal: '#d97706' } }))).toEqual([
      'primary',
      'signal',
      'foreground',
      'muted',
    ])
  })

  test('an app with no brand colour of its own is drawn in its primary and neutrals', () => {
    expect(coverBlocks(documentOf({}))).toEqual(['primary', 'foreground', 'muted', 'border'])
  })
})

describe('coverPreview', () => {
  const cover = coverPreview('harbour <ops>', documentOf({ colors: { signal: '#d97706' } }))

  test('opens with a groupless card marker from 240 to 360 px', () => {
    expect(cover.split('\n')[0]).toBe('<!-- @dsCard height=320 -->')
  })

  test('is one SVG, every fill a token variable, and no literal colour', () => {
    expect(cover.match(/<svg\b/g)).toHaveLength(1)
    const fills = [...cover.matchAll(/fill:var\(--([a-z0-9-]+)\)/g)].map((match) => match[1])
    expect(fills).toEqual(['primary', 'signal', 'foreground', 'muted'])
    expect(cover).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i)
  })

  test('keeps the derivation inside the SVG and escapes the name', () => {
    const derivation = /<svg\b[^>]*>\s*<!--([\s\S]*?)-->/.exec(cover)?.[1] ?? ''
    for (const label of ['blocks:', 'arrangement:', 'pattern:', 'scales:']) {
      expect(derivation).toContain(label)
    }
    expect(cover).toContain('>harbour &lt;ops&gt;</p>')
  })
})

/**
 * A reading of the cover's layout from its markup, without a browser: each
 * element's declarations (its tag, class and id rules from the inline
 * `<style>`, then its `style` attribute), the name and tagline elements, and
 * where each SVG shape starts and ends on the 960 px canvas. It resolves only
 * px and rem lengths; anything else reads as unknown and fails the assertion
 * that needs it.
 */
interface CoverElement {
  readonly tag: string
  readonly declarations: ReadonlyMap<string, string>
  readonly ancestors: readonly CoverElement[]
  readonly text: string[]
  readonly translateX: number
  readonly translateY: number
}

interface CoverLayout {
  readonly name?: { readonly element: CoverElement; readonly lines: readonly string[] }
  readonly tagline?: CoverElement
  readonly shapes: readonly { readonly left: number; readonly bottom: number }[]
  readonly viewBoxWidth?: number
  readonly markerHeight: number
}

const lengthPx = (value: string | undefined): number | undefined => {
  const match = /^(-?\d+(?:\.\d+)?)(px|rem)?$/.exec(value?.trim() ?? '')
  if (match === null) return value?.trim() === '0' ? 0 : undefined
  return Number(match[1]) * (match[2] === 'rem' ? 16 : 1)
}

/** The left side of a `padding`/`margin`/`inset` shorthand. */
const shorthandLeft = (value: string | undefined): number | undefined => {
  const parts = value?.trim().split(/\s+/) ?? []
  const left = parts.length === 4 ? parts[3] : parts.length >= 2 ? parts[1] : parts[0]
  return lengthPx(left)
}

const declarationsOf = (text: string): Map<string, string> =>
  new Map(
    text
      .split(';')
      .map((part) => part.split(':'))
      .filter((pair) => pair.length >= 2)
      .map(([key = '', ...rest]) => [key.trim().toLowerCase(), rest.join(':').trim()])
  )

const attribute = (attrs: string, name: string): string | undefined =>
  new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`).exec(attrs)?.[1]

const unescapeHtml = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')

const readCover = (html: string, appName: string): CoverLayout => {
  const rules = [...html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].flatMap((match) =>
    [...(match[1] ?? '').matchAll(/([^{}]+)\{([^}]*)\}/g)].map((rule) => ({
      selectors: (rule[1] ?? '')
        .split(',')
        .map((selector) => selector.trim().split(/\s+/).pop() ?? ''),
      declarations: declarationsOf(rule[2] ?? ''),
    }))
  )
  const body = html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
  const stack: CoverElement[] = []
  const closed: CoverElement[] = []
  const shapes: { left: number; bottom: number }[] = []
  let viewBoxWidth: number | undefined
  for (const token of body.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
    const [, closing, tag = '', attrs = '', selfClosing, text] = token
    if (text !== undefined) {
      if (text.trim().length > 0) stack.at(-1)?.text.push(text)
      continue
    }
    if (closing === '/') {
      const element = stack.pop()
      if (element !== undefined) closed.push(element)
      continue
    }
    const lower = tag.toLowerCase()
    if (lower === 'br') {
      stack.at(-1)?.text.push('\n')
      continue
    }
    const classes = (attribute(attrs, 'class') ?? '').split(/\s+/).filter(Boolean)
    const id = attribute(attrs, 'id')
    const declarations = new Map<string, string>()
    for (const rule of rules) {
      if (
        rule.selectors.some(
          (selector) =>
            selector === lower ||
            (id !== undefined && selector === `#${id}`) ||
            classes.some((name) => selector === `.${name}`)
        )
      ) {
        for (const [key, value] of rule.declarations) declarations.set(key, value)
      }
    }
    for (const [key, value] of declarationsOf(attribute(attrs, 'style') ?? '')) {
      declarations.set(key, value)
    }
    const parent = stack.at(-1)
    const translate = /translate\(\s*(-?[\d.]+)[\s,]*(-?[\d.]*)\s*\)/.exec(
      attribute(attrs, 'transform') ?? ''
    )
    const element: CoverElement = {
      tag: lower,
      declarations,
      ancestors: [...stack],
      text: [],
      translateX: (parent?.translateX ?? 0) + Number(translate?.[1] ?? 0),
      translateY: (parent?.translateY ?? 0) + Number(translate?.[2] || 0),
    }
    if (lower === 'svg') {
      viewBoxWidth = Number(attribute(attrs, 'viewBox')?.split(/\s+/)[2])
    }
    const number = (name: string): number => Number(attribute(attrs, name) ?? 0)
    switch (lower) {
      case 'rect': {
        shapes.push({
          left: element.translateX + number('x'),
          bottom: element.translateY + number('y') + number('height'),
        })
        break
      }
      case 'circle': {
        shapes.push({
          left: element.translateX + number('cx') - number('r'),
          bottom: element.translateY + number('cy') + number('r'),
        })
        break
      }
      case 'ellipse': {
        shapes.push({
          left: element.translateX + number('cx') - number('rx'),
          bottom: element.translateY + number('cy') + number('ry'),
        })
        break
      }
      case 'line': {
        shapes.push({
          left: element.translateX + Math.min(number('x1'), number('x2')),
          bottom: element.translateY + Math.max(number('y1'), number('y2')),
        })
        break
      }
      default:
        break
    }
    if (selfClosing === '/') closed.push(element)
    else stack.push(element)
  }
  const nameOf = (element: CoverElement): readonly string[] =>
    unescapeHtml(element.text.join(''))
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length > 0)
  const nameIndex = closed.findIndex(
    (element) => nameOf(element).join(' ').replace(/- /g, '-') === appName
  )
  const nameElement = closed[nameIndex]
  const tagline = closed
    .slice(nameIndex + 1)
    .find((element) => element.text.join('').trim().length > 0 && nameIndex >= 0)
  return {
    ...(nameElement === undefined
      ? {}
      : { name: { element: nameElement, lines: nameOf(nameElement) } }),
    ...(tagline === undefined ? {} : { tagline }),
    shapes,
    ...(viewBoxWidth === undefined ? {} : { viewBoxWidth }),
    markerHeight: Number(/^<!-- @dsCard height=(\d+) -->/.exec(html)?.[1]),
  }
}

/** A declaration on the element, else the nearest ancestor that sets it (inherited properties). */
const inherited = (element: CoverElement, property: string): string | undefined =>
  [element, ...[...element.ancestors].reverse()]
    .map((candidate) => candidate.declarations.get(property))
    .find((value) => value !== undefined)

/** How far the element's text sits from the cover's left edge: every left padding, margin and offset on its chain. */
const leftInset = (element: CoverElement): number =>
  [...element.ancestors, element].reduce((sum, candidate) => {
    const d = candidate.declarations
    return (
      sum +
      (lengthPx(d.get('padding-left')) ?? shorthandLeft(d.get('padding')) ?? 0) +
      (lengthPx(d.get('margin-left')) ?? shorthandLeft(d.get('margin')) ?? 0) +
      (lengthPx(d.get('left')) ?? shorthandLeft(d.get('inset')) ?? 0)
    )
  }, 0)

/** The narrowest width the element's text block is held to on its chain. */
const textBlockWidth = (element: CoverElement): number =>
  Math.min(
    ...[...element.ancestors, element].flatMap((candidate) =>
      ['max-width', 'width']
        .map((property) => lengthPx(candidate.declarations.get(property)))
        .filter((value): value is number => value !== undefined)
    )
  )

/** The cover's sans estimate of a line's width: 0.6 em a letter. */
const SANS_EM_PER_LETTER = 0.6

/**
 * The cover's layout, as the Design System type's cover contract sets it (`claude-design/0.2.47/facts.md`): the name is
 * the figure, bottom-left on the ground with a left inset, in a text block at
 * most 440 px wide, sized from 120 down to 64 px so its longest line fits
 * 440 px, a 13–14 px muted tagline under it; every block right of x = 480 —
 * or, for a name too wide for its zone at 64 px, a full-width band 96–120 px
 * tall across the top with the name beneath it.
 */
describe('coverPreview layout', () => {
  const documentWithSignal = documentOf({ colors: { signal: '#d97706' } })

  for (const appName of ['Acme', 'harbour-ops']) {
    describe(`a name that fits its zone: ${appName}`, () => {
      const layout = readCover(coverPreview(appName, documentWithSignal), appName)

      test('the name is a text element of the cover', () => {
        expect(layout.name?.lines.join(' ')).toBeDefined()
      })

      test('the name sits off the left edge, inset at least one 16 px step', () => {
        expect(
          layout.name === undefined ? 0 : leftInset(layout.name.element)
        ).toBeGreaterThanOrEqual(16)
      })

      test('the name and its tagline sit in a text block at most 440 px wide', () => {
        expect(
          layout.name === undefined ? Infinity : textBlockWidth(layout.name.element)
        ).toBeLessThanOrEqual(440)
      })

      test('the name is sized from 64 to 120 px, and its longest line fits 440 px', () => {
        const size = lengthPx(layout.name && inherited(layout.name.element, 'font-size')) ?? 0
        expect(size).toBeGreaterThanOrEqual(64)
        expect(size).toBeLessThanOrEqual(120)
        const longest = Math.max(...(layout.name?.lines ?? ['']).map((line) => line.length))
        expect(longest * SANS_EM_PER_LETTER * size).toBeLessThanOrEqual(440)
        expect(layout.name?.lines.length ?? 0).toBeLessThanOrEqual(2)
      })

      test('one tagline line under the name, 13 to 14 px, in a muted token', () => {
        const tagline = layout.tagline
        const size = lengthPx(tagline && inherited(tagline, 'font-size')) ?? 0
        expect(size).toBeGreaterThanOrEqual(13)
        expect(size).toBeLessThanOrEqual(14)
        expect(tagline === undefined ? '' : (inherited(tagline, 'color') ?? '')).toMatch(
          /^var\(--[a-z0-9-]*muted[a-z0-9-]*\)$/
        )
      })

      test('every colour block sits right of x = 480 on the 960 px canvas', () => {
        expect(layout.viewBoxWidth).toBe(960)
        expect(layout.shapes.length).toBeGreaterThanOrEqual(3)
        for (const shape of layout.shapes) expect(shape.left).toBeGreaterThanOrEqual(480)
      })

      test('the name, its tagline and two steps fit the card height', () => {
        const size = lengthPx(layout.name && inherited(layout.name.element, 'font-size')) ?? 0
        const lines = layout.name?.lines.length ?? 0
        expect(layout.markerHeight).toBeGreaterThanOrEqual(240)
        expect(layout.markerHeight).toBeLessThanOrEqual(360)
        expect(lines * size + 14 * 1.5 + 2 * 16).toBeLessThanOrEqual(layout.markerHeight)
      })
    })
  }

  describe('a name too wide for its zone at 64 px: the top-band skeleton', () => {
    const appName = 'Northwind Logistics Platform'
    const layout = readCover(coverPreview(appName, documentWithSignal), appName)

    test('the blocks form one full-width band 96 to 120 px tall across the top', () => {
      expect(layout.shapes.length).toBeGreaterThanOrEqual(3)
      const bandBottom = Math.max(...layout.shapes.map((shape) => shape.bottom))
      expect(bandBottom).toBeGreaterThanOrEqual(96)
      expect(bandBottom).toBeLessThanOrEqual(120)
    })

    test('the name beneath it is inset, at most 64 px, and fits the width less its insets', () => {
      const element = layout.name?.element
      const inset = element === undefined ? 0 : leftInset(element)
      expect(inset).toBeGreaterThanOrEqual(16)
      const size = lengthPx(element && inherited(element, 'font-size')) ?? Infinity
      expect(size).toBeLessThanOrEqual(64)
      const longest = Math.max(...(layout.name?.lines ?? ['']).map((line) => line.length))
      expect(longest * SANS_EM_PER_LETTER * size).toBeLessThanOrEqual(960 - 2 * inset)
    })

    test('the band, the name, its tagline and two steps fit the card height', () => {
      const size = lengthPx(layout.name && inherited(layout.name.element, 'font-size')) ?? Infinity
      const lines = layout.name?.lines.length ?? 0
      const bandBottom = Math.max(...layout.shapes.map((shape) => shape.bottom))
      expect(bandBottom + 16 + lines * size + 14 * 1.5 + 2 * 16).toBeLessThanOrEqual(
        layout.markerHeight
      )
    })
  })
})

/**
 * The positive control: a hand-written cover that follows that contract, drawn
 * with class rules, reads as compliant. Without
 * it, every assertion above could be failing on the reader rather than on
 * the cover.
 */
describe('the cover layout reader', () => {
  const sample = [
    '<!-- @dsCard height=288 -->',
    '<style>.b1{fill:var(--primary)} .b2{fill:var(--signal)} .text{position:absolute;left:48px;bottom:40px;max-width:440px} .name{font-size:96px;line-height:.95} .tag{font-size:14px;color:var(--muted-foreground)}</style>',
    '<div id="root" style="position:relative;width:960px;height:288px">',
    '  <svg width="960" height="288" viewBox="0 0 960 288">',
    '    <!-- blocks: x / arrangement: x / pattern: x / scales: x -->',
    '    <rect class="b1" x="480" y="0" width="300" height="288"/>',
    '    <g transform="translate(780 0)"><rect class="b2" x="0" y="0" width="180" height="144"/></g>',
    '    <circle class="b2" cx="870" cy="216" r="40"/>',
    '  </svg>',
    '  <div class="text"><p class="name">Acme</p><p class="tag">One calm system.</p></div>',
    '</div>',
  ].join('\n')
  const layout = readCover(sample, 'Acme')

  test('reads the name, its inset, block width, sizes, tagline and every shape of a compliant cover', () => {
    expect(layout.name?.lines).toEqual(['Acme'])
    expect(layout.name === undefined ? 0 : leftInset(layout.name.element)).toBe(48)
    expect(layout.name === undefined ? Infinity : textBlockWidth(layout.name.element)).toBe(440)
    expect(lengthPx(layout.name && inherited(layout.name.element, 'font-size'))).toBe(96)
    expect(lengthPx(layout.tagline && inherited(layout.tagline, 'font-size'))).toBe(14)
    expect(layout.tagline && inherited(layout.tagline, 'color')).toBe('var(--muted-foreground)')
    expect(layout.viewBoxWidth).toBe(960)
    expect(layout.shapes.map((shape) => shape.left)).toEqual([480, 780, 830])
    expect(layout.markerHeight).toBe(288)
  })
})
