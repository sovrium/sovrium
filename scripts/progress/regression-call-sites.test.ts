/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { extractRegressionStepTitles } from './check-progress'
import {
  buildRegressionIdIndex,
  findTestCallSites,
  isRegressionId,
  regressionStepIds,
  resolvableSpecIds,
  stepTitlesCoverSpecId,
} from './regression-call-sites'

/** A folded file in the two forms the skill states. */
const FOLDED = `
test.describe('US-X: kanban', () => {
  test(
    'APP-X-001: a card renders',
    { tag: ['@spec'] },
    async () => {}
  )
  test.fixme('APP-X-002: a pending criterion', { tag: ['@spec'] }, async () => {})
  test(
    'APP-X-REGRESSION: full board workflow',
    { tag: ['@regression', '@domain:pages'] },
    async () => {
      // Form 1 — an opener step carrying the folded sibling's id
      await test.step('APP-X-CARD-REGRESSION: a deals board prints related names', async () => {})
      await test.step('APP-X-001: a card renders', async () => {})
      // Form 2 — the story's first step already boots
      await test.step('APP-X-REGRESSION-5: an asset board — APP-X-029: a stage is coloured', async () => {})
      await test.step('APP-X-010 + APP-X-011: two threads stay two rows', async () => {})
      // await test.step('APP-X-COMMENTED-REGRESSION: never counts', async () => {})
    }
  )
})
`

describe('findTestCallSites', () => {
  test('finds test, test.fixme and test.skip calls with their tags and leading ids', () => {
    const sites = findTestCallSites(FOLDED)
    expect(sites.map((s) => [s.kind, s.id, s.regression])).toEqual([
      ['test', 'APP-X-001', false],
      ['fixme', 'APP-X-002', false],
      ['test', 'APP-X-REGRESSION', true],
    ])
  })

  test('a title saying "async" or "=>" does not cut the header before the tags', () => {
    const [site] = findTestCallSites(
      `test('A-B-REGRESSION: async flows => work', { tag: ['@regression'] }, async () => {})\n`
    )
    expect(site?.regression).toBe(true)
  })

  // The shape of CLI-PACKAGING-ASSET-014 in
  // specs/infrastructure/binary-packaging-tier/embedded-asset-serving.spec.ts: a
  // bare `test.skip()` inside a @spec body, followed by the file's regression.
  // Read as a third call site, its header would run on into the regression's tag
  // array: a phantom second regression and a false split finding.
  const IN_BODY_SKIP = `
  test(
    'CLI-PACKAGING-ASSET-014: an installed binary starts an app that declares authentication',
    { tag: ['@spec', '@domain:packaging'] },
    async ({ page }) => {
      test.setTimeout(90_000)
      if (!(await binaryRunnable())) {
        test.skip()
        return
      }
      test.skip(!runnable, 'the compiled binary is not runnable here')
    }
  )

  test(
    'CLI-PACKAGING-ASSET-REGRESSION: full embedded-asset serving workflow @packaging',
    { tag: ['@regression', '@domain:packaging'] },
    async ({ page }) => {}
  )
`

  test('an in-body test.skip() is an annotation, not a call site', () => {
    const sites = findTestCallSites(IN_BODY_SKIP)
    expect(sites.map((s) => [s.kind, s.id, s.regression])).toEqual([
      ['test', 'CLI-PACKAGING-ASSET-014', false],
      ['test', 'CLI-PACKAGING-ASSET-REGRESSION', true],
    ])
    expect(sites.filter((s) => s.regression)).toHaveLength(1)
  })

  test('a header never runs past the next call site into its tags', () => {
    const sites = findTestCallSites(
      `test('A-B-001: no options and an odd callback', function () {})
` +
        `test('A-B-REGRESSION: r', { tag: ['@regression'] }, async () => {})
`
    )
    expect(sites.map((s) => s.regression)).toEqual([false, true])
  })

  test('a comment between the paren and the title still yields the title', () => {
    const [site] = findTestCallSites(
      `test(\n  // NOTE: a control, not evidence\n  'A-B-003: empty case',\n  { tag: ['@spec'] },\n  async () => {}\n)\n`
    )
    expect(site?.id).toBe('A-B-003')
  })

  test('a quote inside a comment opens no title', () => {
    expect(
      findTestCallSites(`test.skip(\n  // see 'A-B-004: another case'\n  !ready\n)\n`)
    ).toEqual([])
  })

  test.each([
    ["'", `it\\'s "quoted"`],
    ['"', `it's \\"quoted\\"`],
    ['`', `it's "quoted"`],
  ])('a title between %s keeps its escapes and the other quotes', (quote, words) => {
    const [site] = findTestCallSites(
      `test(${quote}A-B-005: ${words}${quote}, { tag: ['@spec'] }, async () => {})\n`
    )
    expect(site?.title).toBe(`A-B-005: ${words}`)
  })

  // Repetitive text up to the 1200 characters a title is looked for in: read in linear time.
  test.each([
    ['slashes on one line', '//'.repeat(550)],
    ['block comments', '/**/'.repeat(280)],
    ['blank lines', '\n'.repeat(1100)],
  ])('a long run of %s is skipped whole, with or without a title after it', (_label, run) => {
    expect(findTestCallSites(`test(${run}\ncondition)\n`)).toEqual([])
    expect(
      findTestCallSites(`test(${run}\n'A-B-006: x', { tag: ['@spec'] }, f)\n`).map((s) => s.id)
    ).toEqual(['A-B-006'])
  })

  test('a long literal of escapes that never closes is no title', () => {
    expect(findTestCallSites(`test('${'\\!'.repeat(590)}\n`)).toEqual([])
  })

  test('test.step and test.describe are not call sites', () => {
    expect(
      findTestCallSites(
        `test.describe('x', () => {})\n  await test.step('A-B-001: y', async () => {})\n`
      )
    ).toEqual([])
  })
})

describe('regression ids resolve through a LEADING step title (both fold forms)', () => {
  test('Form 1 and Form 2 resolve the folded regression id; a commented step does not', () => {
    const ids = regressionStepIds(FOLDED)
    expect(ids.has('APP-X-CARD-REGRESSION')).toBe(true)
    expect(ids.has('APP-X-REGRESSION-5')).toBe(true)
    expect(ids.has('APP-X-COMMENTED-REGRESSION')).toBe(false)
    // An id AFTER ` — ` does not LEAD the title, so it is not a resolution.
    expect(ids.has('APP-X-029')).toBe(false)
  })

  test('`ID + ID:` titles open with two ids', () => {
    const ids = regressionStepIds(FOLDED)
    expect(ids.has('APP-X-010')).toBe(true)
    expect(ids.has('APP-X-011')).toBe(true)
  })

  test('a step inside a NON-regression test resolves nothing', () => {
    const src = `test('A-B-001: x', { tag: ['@spec'] }, async () => {\n  await test.step('A-B-CARD-REGRESSION: y', async () => {})\n})\n`
    expect(regressionStepIds(src).size).toBe(0)
  })

  test('resolvableSpecIds is test titles plus regression step openers', () => {
    const ids = resolvableSpecIds(FOLDED)
    for (const id of [
      'APP-X-001',
      'APP-X-002',
      'APP-X-REGRESSION',
      'APP-X-CARD-REGRESSION',
      'APP-X-REGRESSION-5',
    ]) {
      expect({ id, ok: ids.has(id) }).toEqual({ id, ok: true })
    }
  })

  test('isRegressionId covers base, named family and ordinal', () => {
    expect(
      ['A-B-REGRESSION', 'A-B-CARD-REGRESSION', 'A-B-REGRESSION-12'].every(isRegressionId)
    ).toBe(true)
    expect(isRegressionId('A-B-012')).toBe(false)
  })
})

describe('step COVERAGE counts a spec id in either form (REGRESSION_MISSING_STEPS)', () => {
  const titles = extractRegressionStepTitles(FOLDED)

  test('Form 1: the spec id opens its own step', () => {
    expect(stepTitlesCoverSpecId(titles, 'APP-X-001')).toBe(true)
  })

  test('Form 2: the spec id follows ` — ` after the folded regression id', () => {
    expect(stepTitlesCoverSpecId(titles, 'APP-X-029')).toBe(true)
  })

  test('an id in no step title is not covered, and a commented step covers nothing', () => {
    expect(stepTitlesCoverSpecId(titles, 'APP-X-099')).toBe(false)
    expect(titles.some((t) => t.includes('APP-X-COMMENTED-REGRESSION'))).toBe(false)
  })
})

describe('buildRegressionIdIndex', () => {
  test('maps a regression id to the first file answering for it', async () => {
    const files: Record<string, string> = { 'specs/a.spec.ts': FOLDED, 'specs/b.spec.ts': FOLDED }
    const index = await buildRegressionIdIndex(Object.keys(files), async (p) => files[p] ?? '')
    expect(index.get('APP-X-CARD-REGRESSION')).toBe('specs/a.spec.ts')
    expect(index.has('APP-X-001')).toBe(false)
  })
})
