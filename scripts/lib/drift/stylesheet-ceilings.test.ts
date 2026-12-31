/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the stylesheet ceilings (ADR-059, "Gates first", Amendments 2
 * and 3).
 *
 * The ceiling rule is pinned on fixture numbers. The two-island sample is
 * pinned against the spec it copies: a ceiling measured on a page the
 * behavioural check no longer weighs would guard a page nobody looks at. The
 * hosted-form sample is pinned to that page plus a form of no part, so the
 * difference between the two numbers is what the base form costs, and the
 * every-part sample to forms declaring every `form:*` part the runtime lists.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { decodeAppConfigObject } from '@/application/use-cases/config/decode-app-config'
import { declaredFeatureCssTypes } from '@/infrastructure/css/feature-css-types'
import {
  EVERY_FORM_PART_SAMPLE_APP,
  FORM_PARTS,
  formatFormPartCost,
  formatStylesheetReading,
  HOSTED_FORM_SAMPLE_APP,
  measureStylesheet,
  STYLESHEET_CEILINGS,
  STYLESHEET_DEAD_BAND_BYTES,
  STYLESHEET_SLACK_BYTES,
  stylesheetCeilingFindings,
  TWO_ISLAND_SAMPLE_APP,
} from './stylesheet-ceilings'
import type { App } from '@/domain/models/app'

const decodedParts = (sample: unknown): readonly string[] => {
  const decoded = decodeAppConfigObject(sample)
  if (!decoded.valid) throw new Error('sample does not decode')
  return [...declaredFeatureCssTypes(decoded.app as App)].filter((type) => type.startsWith('form:'))
}

const SPEC_PATH = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  'specs',
  'ecoconception',
  'default-render-page-weight.spec.ts'
)

const FIXTURE = { title: 'SAMPLE STYLESHEET', constant: 'SAMPLE_CEILING', growth: 'a cause' }

describe('stylesheetCeilingFindings', () => {
  test('a reading at or under the ceiling, within the slack, passes', () => {
    expect(stylesheetCeilingFindings(FIXTURE, 1000, 1000, 512)).toEqual([])
    expect(stylesheetCeilingFindings(FIXTURE, 1000, 1512, 512)).toEqual([])
  })

  test('a reading over the ceiling fails, names the constant and the value to write', () => {
    const [finding] = stylesheetCeilingFindings(FIXTURE, 1100, 1000, 512)
    expect(finding).toContain('SAMPLE STYLESHEET CEILING EXCEEDED by 100 B')
    expect(finding).toContain('Most likely a cause.')
    expect(finding).toContain('set SAMPLE_CEILING in')
    expect(finding).toContain('to 1612 (measured + 512 B)')
  })

  test('a drop within the dead band passes, so a sibling branch needs no one-byte edit', () => {
    expect(stylesheetCeilingFindings(FIXTURE, 999, 1512, 512, 256)).toEqual([])
    expect(stylesheetCeilingFindings(FIXTURE, 744, 1512, 512, 256)).toEqual([])
  })

  test('a drop past the dead band fails as LOOSE, so the win is banked', () => {
    const [finding] = stylesheetCeilingFindings(FIXTURE, 700, 1500, 512, 256)
    expect(finding).toContain('IS LOOSE by 288 B (over the 256 B dead band)')
    expect(finding).toContain('to 1212 (measured + 512 B) in this commit')
    expect(stylesheetCeilingFindings(FIXTURE, 743, 1512, 512, 256)).toHaveLength(1)
  })

  test('each ceiling carries its own slack, and the parts budget the wider one', () => {
    const byId = new Map(STYLESHEET_CEILINGS.map((ceiling) => [ceiling.id, ceiling]))
    expect(byId.get('two-island')?.slack).toBe(STYLESHEET_SLACK_BYTES)
    expect(byId.get('hosted-form')?.slack).toBe(STYLESHEET_SLACK_BYTES)
    expect(byId.get('every-form-part')?.slack).toBeGreaterThan(STYLESHEET_SLACK_BYTES)
    expect(STYLESHEET_DEAD_BAND_BYTES).toBeLessThan(STYLESHEET_SLACK_BYTES)
    for (const ceiling of STYLESHEET_CEILINGS) {
      expect(ceiling.ceiling, ceiling.id).toBeGreaterThan(ceiling.slack)
    }
  })

  test('the part census prints its cost and class count', () => {
    expect(formatFormPartCost({ part: 'form:scale', bytes: 935, classes: 7 })).toBe(
      'form:scale +935 B (7 classes)'
    )
    expect(formatFormPartCost({ part: 'form:x', bytes: 56, classes: 1 })).toBe(
      'form:x +56 B (1 class)'
    )
  })

  test('the scope line prints the reading, the ceiling and the headroom', () => {
    const [ceiling] = STYLESHEET_CEILINGS
    if (ceiling === undefined) throw new Error('no ceiling')
    const line = formatStylesheetReading({
      ceiling: { ...ceiling, ceiling: 2000 },
      measured: 1500,
      findings: [],
    })
    expect(line).toBe('two-island 1,500 B / 2,000 B (500 B headroom)')
  })
})

describe('TWO_ISLAND_SAMPLE_APP', () => {
  test('decodes with the engine decoder', () => {
    expect(decodeAppConfigObject(TWO_ISLAND_SAMPLE_APP).valid).toBe(true)
  })

  test('is still the page ADMIN-ECO-PAGE-WEIGHT-007 weighs', () => {
    const spec = readFileSync(SPEC_PATH, 'utf-8')
    expect(spec).toContain('ADMIN-ECO-PAGE-WEIGHT-007')
    const twoIslandApp = spec.slice(
      spec.indexOf('const TWO_ISLAND_APP = pageShell(['),
      spec.indexOf('])', spec.indexOf('const TWO_ISLAND_APP = pageShell(['))
    )
    const [page] = TWO_ISLAND_SAMPLE_APP.pages
    for (const component of page.components) {
      expect(twoIslandApp).toContain(`type: '${component.type}'`)
    }
    for (const label of ['Docs', 'Pricing', 'Get started', 'Start free trial', 'Book a demo']) {
      expect(twoIslandApp).toContain(`'${label}'`)
    }
    expect(spec).toContain(`name: '${page.name}'`)
  })

  test('declares no form, so its number prices CORE alone', () => {
    expect('forms' in TWO_ISLAND_SAMPLE_APP).toBe(false)
  })
})

describe('HOSTED_FORM_SAMPLE_APP', () => {
  test('decodes with the engine decoder', () => {
    expect(decodeAppConfigObject(HOSTED_FORM_SAMPLE_APP).valid).toBe(true)
  })

  test('is the two-island page plus one hosted form', () => {
    expect(HOSTED_FORM_SAMPLE_APP.pages).toEqual(TWO_ISLAND_SAMPLE_APP.pages)
    expect(HOSTED_FORM_SAMPLE_APP.forms).toHaveLength(1)
  })

  test('declares no form part, so its number prices the base form alone', () => {
    expect(decodedParts(HOSTED_FORM_SAMPLE_APP)).toEqual([])
  })
})

describe('EVERY_FORM_PART_SAMPLE_APP', () => {
  test('decodes with the engine decoder', () => {
    expect(decodeAppConfigObject(EVERY_FORM_PART_SAMPLE_APP).valid).toBe(true)
  })

  test('is the two-island page plus the base form and the forms drawing the parts', () => {
    expect(EVERY_FORM_PART_SAMPLE_APP.pages).toEqual(TWO_ISLAND_SAMPLE_APP.pages)
    expect(EVERY_FORM_PART_SAMPLE_APP.forms[0]).toEqual(HOSTED_FORM_SAMPLE_APP.forms[0])
  })

  test('declares every form part the runtime lists: a new part adds its question here', () => {
    expect(FORM_PARTS.length).toBeGreaterThan(0)
    expect(decodedParts(EVERY_FORM_PART_SAMPLE_APP)).toEqual([...FORM_PARTS])
  })
})

describe('measureStylesheet', () => {
  test('refuses a non-default compile context instead of reading a number under it', async () => {
    await expect(
      measureStylesheet(TWO_ISLAND_SAMPLE_APP, { ECO_DESIGN_LAYER: 'off' })
    ).rejects.toThrow(/default compile context/)
    await expect(
      measureStylesheet(TWO_ISLAND_SAMPLE_APP, { SOVRIUM_FORCE_NATIVE_FREE_CSS: '1' })
    ).rejects.toThrow(/default compile context/)
  })
})
