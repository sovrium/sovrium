/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { LucideGlyph } from '../../design/lucide-glyph'
import { isLucideIconNode } from '../../design/lucide-icon-node'
import { kebabToPascalCase, resolveLucideIcon, resolveLucideIconNode } from './lucide-resolver'

/**
 * `resolveLucideIconNode` reads the geometry back off a `forwardRef` component
 * by invoking its render — a documented-but-internal shape of `lucide-react`.
 * These run against the REAL package on purpose: a lucide upgrade that changes
 * that shape must fail here, loudly, rather than silently blanking every icon
 * on every island (which nothing else would catch — the islands render a
 * missing icon as "no icon", exactly as they render an unknown NAME).
 */
describe('resolveLucideIconNode', () => {
  test('returns serializable geometry for a known kebab-case name', () => {
    const node = resolveLucideIconNode('house')

    expect(node).toBeDefined()
    expect(Array.isArray(node)).toBe(true)
    expect(node?.length).toBeGreaterThan(0)
    // Survives the data-island-props round trip unchanged — that is the whole
    // reason geometry is sent instead of a component.
    expect(JSON.parse(JSON.stringify(node))).toEqual(node)
  })

  test('geometry passes the client-side shape guard', () => {
    // The two halves must agree: anything the server emits, the island must
    // accept. A drift between them renders nothing, on every icon.
    for (const name of ['house', 'users', 'dollar-sign', 'circle-arrow-out-up-right']) {
      expect(isLucideIconNode(resolveLucideIconNode(name))).toBe(true)
    }
  })

  test('every icon name the shipped configs and specs use resolves', () => {
    // The vocabulary is an open `Schema.String`, so this is a sample rather than
    // an exhaustive set — but a lucide rename that drops one of these is a
    // visible regression on a surface that ships.
    const used = ['calendar', 'check', 'copy', 'pencil', 'settings', 'trash', 'users', 'zap']
    for (const name of used) {
      expect(resolveLucideIconNode(name)).toBeDefined()
    }
  })

  test('returns undefined for an unknown name, an empty name and undefined', () => {
    // `fa-home` and `gear` are real fixture values in specs/ — deliberately NOT
    // lucide names, exercising the "no icon" fallback.
    expect(resolveLucideIconNode('fa-home')).toBeUndefined()
    expect(resolveLucideIconNode('gear')).toBeUndefined()
    expect(resolveLucideIconNode('')).toBeUndefined()
    expect(resolveLucideIconNode(undefined)).toBeUndefined()
  })

  test('agrees with resolveLucideIcon on which names are known', () => {
    for (const name of ['house', 'users', 'fa-home', 'definitely-not-an-icon']) {
      expect(resolveLucideIconNode(name) !== undefined).toBe(resolveLucideIcon(name) !== undefined)
    }
  })
})

/**
 * The two halves, joined: geometry resolved on the server and then DRAWN.
 *
 * `resolveLucideIconNode` returning an array is necessary but not sufficient —
 * the geometry still has to reach `LucideGlyph` and come out as `<path>`. This
 * renders the real component with the real package so a library change that
 * moves either the resolver's read OR `Icon`'s prop contract fails here, rather
 * than shipping a sidebar of blank squares.
 *
 * It is a presentation-layer unit test, which the Testing Trophy normally
 * refuses (ADR-010). It earns its place on the same grounds as the probe above:
 * the thing under test is a third-party internal SHAPE, and the failure mode is
 * silent — an icon that renders as nothing is indistinguishable from an icon
 * nobody configured.
 */
const renderGlyph = (name: string): string =>
  renderToString(
    createElement(LucideGlyph, { iconNode: resolveLucideIconNode(name), name, size: 16 })
  )

describe('LucideGlyph draws server-resolved geometry', () => {
  test('emits one <path d=…> per drawing primitive', () => {
    const html = renderGlyph('house')

    expect(html).toContain('<svg')
    // Geometry present, not merely an <svg> wrapper.
    expect(html.match(/<path d="/g)?.length ?? 0).toBeGreaterThan(0)
  })

  test('keeps the `lucide lucide-<name>` class contract', () => {
    // `specs/pages/layout/markdown-pages/collection-nav-section-icons.spec.ts`
    // locates icons as `svg.lucide-compass`, so this is a DOM contract.
    expect(renderGlyph('compass')).toMatch(/class="[^"]*\blucide\b[^"]*\blucide-compass\b/)
  })

  test('draws every icon name the shipped configs and specs use', () => {
    for (const name of ['calendar', 'check', 'copy', 'pencil', 'settings', 'trash', 'users']) {
      expect(
        renderGlyph(name).match(/<path d="|<circle |<rect |<line |<polyline /g)?.length ?? 0
      ).toBeGreaterThan(0)
    }
  })

  test('renders nothing for an unknown name', () => {
    expect(renderGlyph('definitely-not-an-icon')).toBe('')
  })
})

describe('kebabToPascalCase', () => {
  test('converts kebab-case to PascalCase', () => {
    expect(kebabToPascalCase('check-circle')).toBe('CheckCircle')
    expect(kebabToPascalCase('arrow-right')).toBe('ArrowRight')
    expect(kebabToPascalCase('x')).toBe('X')
    expect(kebabToPascalCase('settings')).toBe('Settings')
  })
})

describe('isLucideIconNode', () => {
  test('accepts a well-formed node', () => {
    expect(isLucideIconNode([['path', { d: 'M0 0', key: 'a' }]])).toBe(true)
    expect(isLucideIconNode([['circle', { cx: 12, cy: 12, r: 10, key: 'b' }]])).toBe(true)
  })

  test('rejects a tag outside Lucide drawing primitives', () => {
    // The geometry becomes React elements, so the tag is the one field worth
    // constraining — a `script`/`foreignObject` must never be constructible
    // from a data attribute.
    expect(isLucideIconNode([['script', { src: 'x' }]])).toBe(false)
    expect(isLucideIconNode([['foreignObject', {}]])).toBe(false)
  })

  test('rejects malformed shapes', () => {
    expect(isLucideIconNode(undefined)).toBe(false)
    expect(isLucideIconNode('path')).toBe(false)
    expect(isLucideIconNode([['path']])).toBe(false)
    expect(isLucideIconNode([['path', null]])).toBe(false)
    expect(isLucideIconNode([['path', { d: { nested: true } }]])).toBe(false)
  })
})
