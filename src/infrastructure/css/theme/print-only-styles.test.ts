/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { buildSourceCSS } from '../source-css'
import { cssCompileKey } from '../versioned-css-path'
import { V1_ROOT_DARK } from './default-theme-layer'
import { generatePrintOnlyStyles, offPaper } from './print-only-styles'
import type { App } from '@/domain/models/app'

const appOf = (components: readonly unknown[], extra: Record<string, unknown> = {}): App =>
  ({
    name: 'clinic',
    pages: [{ name: 'summary', path: '/summary', components }],
    ...extra,
  }) as unknown as App

const PLAIN = appOf([{ type: 'text', element: 'h1', content: 'Intake summary' }])
const PRINTS = appOf([
  { type: 'text', element: 'h1', content: 'Intake summary' },
  { type: 'button', content: 'Download PDF', action: { type: 'print' } },
])
const MEDIUM = appOf([{ type: 'text', content: 'Hint', visibility: { media: 'screen' } }])

describe('generatePrintOnlyStyles', () => {
  test('an app that prints no page carries only the print-only line, as before', () => {
    const plain = generatePrintOnlyStyles(PLAIN)
    expect(plain).toBe(generatePrintOnlyStyles())
    expect(plain).toContain(':where([data-print-only])')
    expect(plain).not.toContain('@media print')
    expect(plain).not.toContain('data-screen-only')
  })

  test('an app with a print button carries the page print sheet', () => {
    const sheet = generatePrintOnlyStyles(PRINTS)
    expect(sheet).toContain(':where([data-print-only])')
    expect(sheet).toContain('@media print')
    // Left off paper: navigation, sidebars, buttons, toasts, dialogs and screen-only parts.
    for (const selector of [
      'nav',
      "[role='navigation']",
      "[data-slot='sidebar']",
      'button',
      '[data-sonner-toaster]',
      "[role='dialog']",
      '[data-sovrium-badge]',
      '[data-screen-only]',
    ])
      expect(sheet).toContain(selector)
    // Kept whole, and never wider than the page.
    expect(sheet).toContain("[data-island='chart'], [data-island='kpi'], img, figure, tr")
    expect(sheet).toContain('break-inside: avoid')
    expect(sheet).toContain("[data-island='chart'] svg")
    expect(sheet).toContain('max-width: 100%')
    expect(sheet).toContain('break-after: avoid')
    expect(sheet).toContain('print-color-adjust: economy')
  })

  test('a component shown on one medium only brings the sheet in too', () => {
    expect(generatePrintOnlyStyles(MEDIUM)).toContain('[data-screen-only]')
  })
})

describe('offPaper', () => {
  test('wraps css in a screen-only condition, and leaves nothing as nothing', () => {
    expect(offPaper('a{color:red}')).toBe('@media not print {\n  a{color:red}\n  }')
    expect(offPaper('')).toBe('')
  })
})

describe('the gate reaches the stylesheet and its key', () => {
  test('an app that prints no page compiles exactly the source it did before', () => {
    const plain = buildSourceCSS(PLAIN)
    expect(plain).not.toContain('/* ── The page on paper ── */')
    expect(plain).not.toContain(offPaper(V1_ROOT_DARK))
    expect(plain).toContain(V1_ROOT_DARK)
    expect(buildSourceCSS()).toBe(buildSourceCSS(appOf([])))
  })

  test('the gated parts are the only bytes a print adds to the source', () => {
    const sheet = generatePrintOnlyStyles(PRINTS).slice(generatePrintOnlyStyles(PLAIN).length)
    const prints = buildSourceCSS(PRINTS)
    expect(prints.replace(sheet, '').replace(offPaper(V1_ROOT_DARK), V1_ROOT_DARK)).toBe(
      buildSourceCSS(PLAIN)
    )
  })

  test('an app that prints keeps its dark palette off paper, so paper is light', () => {
    const prints = buildSourceCSS(PRINTS)
    expect(prints).toContain('/* ── The page on paper ── */')
    expect(prints).toContain(offPaper(V1_ROOT_DARK))
  })

  test('an authored dark palette stands down on paper too', () => {
    const design = { colors: { primary: '#2563eb' }, darkColors: { primary: '#60a5fa' } }
    const plain = buildSourceCSS(appOf([], { design }))
    const prints = buildSourceCSS(
      appOf([{ type: 'button', action: { type: 'print' } }], { design })
    )
    expect(plain).not.toContain('@media not print {\n  html:is(.dark')
    expect(prints.split('@media not print').length).toBeGreaterThan(
      plain.split('@media not print').length + 1
    )
  })

  test('two apps differing only in a print never share a compile key', () => {
    expect(cssCompileKey(PRINTS)).not.toBe(cssCompileKey(PLAIN))
    expect(cssCompileKey(PRINTS).endsWith(':prints')).toBe(true)
    expect(cssCompileKey(PLAIN).endsWith(':prints')).toBe(false)
  })
})
