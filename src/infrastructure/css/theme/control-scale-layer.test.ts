/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { buildSourceCSS } from '@/infrastructure/css/source-css'
import { CONTROL_SPACING_STEPS, generateControlScaleLayer } from './control-scale-layer'
import type { App } from '@/domain/models/app'
import type { Design } from '@/domain/models/app/design'

const STEPS = {
  compact: { rowY: '5px', controlH: '40px', buttonH: '36px', gap: '7px', text: '11px' },
  cozy: { rowY: '12px', controlH: '48px', buttonH: '44px', gap: '8px', text: '15px' },
  roomy: { rowY: '16px', controlH: '56px', buttonH: '48px', gap: '16px', text: '17px' },
} as const

const design = (members: Record<string, unknown>): Design => members as unknown as Design

const scaled = (typeScale?: Record<string, unknown>): Design =>
  design({ density: { controls: 'scaled', steps: STEPS }, ...(typeScale ? { typeScale } : {}) })

const TEMPLATES_DIR = join(import.meta.dir, '../../../templates')

/** Every shipped template's `design`, read from its config. */
const templateDesigns = (): readonly (readonly [string, Design])[] =>
  readdirSync(TEMPLATES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(TEMPLATES_DIR, entry.name, 'config', 'design.yaml'))
    .filter((path) => existsSync(path))
    .map((path) => [path, Bun.YAML.parse(readFileSync(path, 'utf8')) as Design])

/** An app declaring a density and a body step. */
const app = (density: Record<string, unknown>): App =>
  ({
    name: 'invariant',
    design: { density, typeScale: { steps: { body: { size: '17px' } } } },
  }) as unknown as App

describe('generateControlScaleLayer — the default is untouched', () => {
  test('returns the empty string with no design, no `controls`, and `controls: fixed`', () => {
    expect(generateControlScaleLayer(undefined)).toBe('')
    expect(generateControlScaleLayer(design({}))).toBe('')
    expect(generateControlScaleLayer(design({ density: { steps: STEPS } }))).toBe('')
    expect(
      generateControlScaleLayer(design({ density: { controls: 'fixed', steps: STEPS } }))
    ).toBe('')
  })

  test("returns the empty string for every shipped template's design", () => {
    const designs = templateDesigns()
    expect(designs.length).toBeGreaterThan(0)
    for (const [, templateDesign] of designs) {
      expect(generateControlScaleLayer(templateDesign)).toBe('')
    }
  })

  test('leaves the source stylesheet byte-identical between an absent `controls` and `fixed`', () => {
    expect(buildSourceCSS(app({ controls: 'fixed', steps: STEPS }))).toBe(
      buildSourceCSS(app({ steps: STEPS }))
    )
  })
})

describe('generateControlScaleLayer — under `controls: scaled`', () => {
  test('sets both units, the ordinary one floored at 24px, the small one at 28px, and re-bases every named spacing step', () => {
    const css = generateControlScaleLayer(scaled())
    expect(css.startsWith('@layer utilities {')).toBe(true)
    expect(css).toContain('calc(max(var(--sv-density-control-h),24px)/8)')
    expect(css).toContain('calc(max(var(--sv-density-button-h),28px)/7)')
    for (const step of CONTROL_SPACING_STEPS) {
      expect(css).toContain(`--spacing-${step}: calc(var(`)
    }
  })

  test('re-bases the named numeric spacing steps and leaves the absolute ones alone', () => {
    expect(CONTROL_SPACING_STEPS).toEqual([
      '0-5',
      '1',
      '1-5',
      '2',
      '2-5',
      '3',
      '4',
      '5',
      '6',
      '8',
      '10',
      '12',
      '16',
      '20',
      '24',
      '32',
    ])
    const css = generateControlScaleLayer(scaled())
    expect(css).not.toContain('--spacing-0:')
    expect(css).not.toContain('--spacing-px:')
    expect(css).toContain('--spacing-2-5: calc(var(--sv-control-unit)*2.5);')
  })

  test('re-points control text only at the steps the type scale declares', () => {
    expect(generateControlScaleLayer(scaled())).not.toContain('--text-')
    const bodyOnly = generateControlScaleLayer(scaled({ steps: { body: { size: '17px' } } }))
    expect(bodyOnly).toContain('--text-sm: var(--text-body);')
    expect(bodyOnly).toContain('--text-base: var(--text-body);')
    expect(bodyOnly).not.toContain('bodySmall')
    // No leading declared: the engine's own leading ratio stays.
    expect(bodyOnly).not.toContain('--line-height')

    const both = generateControlScaleLayer(
      scaled({
        steps: {
          body: { size: '17px', lineHeight: 1.53 },
          bodySmall: { size: '15px', lineHeight: 1.47 },
        },
      })
    )
    expect(both).toContain('--text-sm--line-height: var(--text-body--line-height);')
    expect(both).toContain('--text-xs: var(--text-bodySmall);')
    // Every scaled button carrying the literal, small or raised to the default
    // height, and the two anatomy slots drawn with the small recipe: the class
    // suffix sits on EACH selector of the list, not only the last one
    for (const slot of ['button', 'data-table-view-options', 'popover-trigger']) {
      expect(both).toContain(
        `:where([data-slot=${slot}]:not([data-design-app-scope] *)).text-\\[0\\.8rem\\]`
      )
    }
    expect(both).toContain('.text-\\[0\\.8rem\\] {')
    expect(both).toContain('font-size: var(--text-bodySmall);')
  })

  test('reaches the items of every menu kind the shared menu panel draws', () => {
    // The panel stamps `${kind}-item` for the dropdown, the context menu and
    // the menubar alike; a kind missing here draws at its recipe's own size.
    const css = generateControlScaleLayer(scaled())
    for (const kind of ['dropdown-menu', 'context-menu', 'menubar'] as const) {
      expect(css).toContain(`:where([data-slot=${kind}-item]`)
    }
  })

  test('measures the date trigger in ninths of `controlH`, so its nine-step recipe draws exactly `controlH`', () => {
    const css = generateControlScaleLayer(scaled({ steps: { body: { size: '17px' } } }))
    expect(css).toContain(
      ':where([data-slot=date-picker-trigger]:not([data-design-app-scope] *)) {\n    --sv-control-unit: calc(max(var(--sv-density-control-h),24px)/9);'
    )
    const textRule = css
      .split('\n\n')
      .find((block) => block.includes('--text-base: var(--text-body);'))
    expect(textRule).toContain('[data-slot=date-picker-trigger]')
  })

  test('reaches the controls drawn with a button recipe under their own anatomy slot', () => {
    const blocks = generateControlScaleLayer(scaled()).split('\n\n')
    const unitBlock = (divisor: string) =>
      blocks.find((block) => block.includes(`--sv-control-unit: calc(`) && block.includes(divisor))
    const ordinary = unitBlock(',24px)/8)')
    const small = unitBlock(',28px)/7)')
    // A reorderable grip is a small button, and so is the View trigger drawn in
    // a bottom bar
    expect(small).toContain(':where([data-slot=data-table-view-options]:not(.h-8)')
    expect(small).toContain(':where([data-slot=reorderable-list-handle]')
    // The table toolbar's controls, raised to the search box's 32px, are
    // measured as ordinary controls, so they stand level with it; a small
    // button at its own height stays small
    expect(ordinary).toContain(':where([data-slot=button][data-size=sm].h-8')
    expect(ordinary).toContain(':where([data-slot=data-table-view-options].h-8')
    expect(small).toContain(
      ':where([data-slot=button]:is([data-size=sm],[data-size=xs],[data-size=icon-sm],[data-size=icon-xs]):not([data-size=sm].h-8)'
    )
    // A popover trigger takes the size of the button it was declared with, and
    // one with no size (its first child is no button) is left alone
    expect(small).toContain(':where([data-slot=popover-trigger]:is([data-size=sm],')
    expect(ordinary).toContain(':where([data-slot=popover-trigger][data-size]:not([data-size=sm],')
    expect(ordinary).not.toContain(':where([data-slot=popover-trigger]:not(')
  })

  test("gives a toast's action, Retry and dismiss control a `buttonH` hit area, the dismiss as wide", () => {
    const css = generateControlScaleLayer(scaled())
    // The action and the Retry both carry `data-toast-action`
    expect(css).toContain(
      ':where([data-toast-action]:not([data-design-app-scope] *)),\n  :where([data-toast-dismiss]:not([data-design-app-scope] *)) {\n    min-height: max(var(--sv-density-button-h),28px);'
    )
    expect(css).toContain(
      ':where([data-toast-dismiss]:not([data-design-app-scope] *)) {\n    min-width: max(var(--sv-density-button-h),28px);'
    )
    expect(css).not.toContain(
      ':where([data-toast-action]:not([data-design-app-scope] *)) {\n    min-width'
    )
  })

  test('gives the controls drawn at a literal size a `buttonH` hit area that keeps their look', () => {
    const css = generateControlScaleLayer(scaled())
    for (const target of [
      '[data-slot=sidebar-trigger][data-sidebar=trigger]',
      '[data-slot=sidebar-menu-action]',
      'button[data-sort-control]',
      '[data-slot=checkbox]>input[type=checkbox]',
      '[data-slot=switch]',
    ]) {
      expect(css).toContain(`:where(${target}:not([data-design-app-scope] *))::before`)
    }
    expect(css).toContain('width: max(100%,max(var(--sv-density-button-h),28px));')
    expect(css).toContain('height: max(100%,max(var(--sv-density-button-h),28px));')
  })

  test("grows a grid's body rows to at least `buttonH`", () => {
    expect(generateControlScaleLayer(scaled())).toContain(
      ':where([data-slot=table-body]>[data-slot=table-row]:not([data-design-app-scope] *)) {\n    height: max(var(--sv-density-button-h),28px);'
    )
  })

  test("sizes a sign-in form's fields and a search box's wrapper with the ladder", () => {
    const blocks = generateControlScaleLayer(scaled()).split('\n\n')
    const ordinary = blocks.find(
      (block) => block.includes(`--sv-control-unit: calc(`) && block.includes(',24px)/8)')
    )
    expect(ordinary).toContain(':where(input[data-component-type=input]')
    expect(ordinary).toContain(':where([data-slot=search-input]')
  })

  test("reaches a grid cell's link, a breadcrumb's links and the grid's selection column", () => {
    const css = generateControlScaleLayer(scaled())
    // A cell's lone link: padded to `buttonH` around its line, the padding taken back
    expect(css).toContain(
      ':where([data-slot=table-cell]>a[href]:not([data-row-link]):not([data-design-app-scope] *))[href]'
    )
    expect(css).toContain(
      'padding-block: max(0px,calc((max(var(--sv-density-button-h),28px) - 1lh)/2));'
    )
    // A breadcrumb's link: each line `buttonH` high
    expect(css).toContain(
      ':where([data-slot=breadcrumb-link]:not([data-design-app-scope] *)) {\n    line-height: max(var(--sv-density-button-h),28px);'
    )
    // The selection column: `buttonH` wide, the full-width grid's column too
    expect(css).toContain('[data-slot=table-cell]:has(>[data-slot=checkbox]:only-child)')
    expect(css).toContain('width: max(var(--sv-density-button-h),28px) !important;')
    expect(css).toContain(
      '>[data-resize-handle]:not([data-design-app-scope] *)) {\n    pointer-events: none;'
    )
  })

  test("raises the label of an input group's buttons to `bodySmall`, as a small button's", () => {
    const css = generateControlScaleLayer(scaled({ steps: { bodySmall: { size: '15px' } } }))
    expect(css).toContain(
      ':where([data-slot=input-group-button]:not([data-design-app-scope] *)).text-\\[0\\.8rem\\]'
    )
  })

  test('makes an item of a grid read as items at least `buttonH` high, its stacked lines centred', () => {
    const css = generateControlScaleLayer(scaled())
    expect(css).toContain(
      ':where([data-table-phone-row]:not([data-design-app-scope] *)) {\n    min-height: max(var(--sv-density-button-h),28px);'
    )
    expect(css).toContain(
      ':where([data-table-phone-row].flex-col:not([data-design-app-scope] *)) {\n    justify-content: center;'
    )
    expect(generateControlScaleLayer({ density: { controls: 'fixed' } } as never)).toBe('')
  })

  test('sets the minimum heights of menu items and tabs from the ladder', () => {
    const css = generateControlScaleLayer(scaled())
    expect(css).toContain('min-height: max(var(--sv-density-button-h),28px);')
    expect(css).toContain('min-height: max(var(--sv-density-control-h),24px);')
  })

  test('never reaches the design-system specimen area, and every selector is zero-specificity', () => {
    const css = generateControlScaleLayer(scaled({ steps: { bodySmall: { size: '15px' } } }))
    const selectors = css
      .split('\n')
      .filter((line) => line.trimStart().startsWith(':where('))
      .map((line) => line.trim())
    expect(selectors.length).toBeGreaterThan(0)
    for (const selector of selectors) {
      expect(selector).toContain(':not([data-design-app-scope] *))')
    }
  })

  test('carries no authored string: the output depends only on which steps are declared', () => {
    // Two designs whose sizes differ but declare the same steps produce the
    // same block: every length is a var() of a value density and the type
    // scale already validate and emit.
    const a = generateControlScaleLayer(
      scaled({ steps: { body: { size: '17px', lineHeight: 1.5 } } })
    )
    const b = generateControlScaleLayer(
      design({
        density: {
          controls: 'scaled',
          steps: { ...STEPS, cozy: { ...STEPS.cozy, controlH: '52px' } },
        },
        typeScale: {
          families: { body: { family: '"}</style><script>' } },
          steps: { body: { size: '99px', lineHeight: 2 } },
        },
      })
    )
    expect(a).toBe(b)
    expect(a).not.toContain('17px')
    expect(a).not.toContain('48px')
  })
})
